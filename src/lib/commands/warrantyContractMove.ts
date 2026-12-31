import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { documentStoreFor, itemDocumentStore } from "@/lib/storage";
import { assertItemsCanonical } from "@/lib/items/canonical";
import { RecordNotFoundError, RecordValidationError, StaleEditError } from "@/lib/commands/shared";
import { parseDocumentCategory, productKindFromCategory } from "@/lib/documents/categories";
import { updateContractCommand } from "@/lib/commands/contracts";
import { activeSnoozeUntil, snoozeKey } from "@/lib/snooze";
import { getDueContext } from "@/lib/appSettings";
import type { CalendarDay } from "@/lib/duePolicy";

// #458 — the Warranty Contract Category is retired: a warranty is kept on an
// Item. This moves one such Contract across, when someone asks for it.
//
// The Item takes the Contract's title, provider, dates, cost, notes, Property
// link, Reminder settings, a running Snooze and a copy of every Document
// (versions and Trash included). What an Item has no field for (contract
// number, contact, recurring billing, renewal, notice period, tax, Vehicle)
// is written into its notes. The Contract then goes to Trash, not away, and
// leaves the Category, so it can be restored for as long as Trash keeps it
// but can't be moved a second time.

/** The sourceKind of an Item Document copied from a Contract's Document. */
export const CONTRACT_SOURCE = "CONTRACT";

const NOTES_MAX = 5000;

type MovedContract = NonNullable<Awaited<ReturnType<typeof readWarrantyContract>>>;

function readWarrantyContract(id: string) {
  return prisma.contract.findFirst({
    where: { id, deletedAt: null },
    include: {
      documents: { orderBy: { uploadedAt: "asc" } },
      vehicle: { select: { label: true } },
      property: { select: { deletedAt: true } },
    },
  });
}

// What a change to a Document during the move would alter: compared again
// inside the transaction, since a Document write doesn't touch the Contract.
const documentsKey = (documents: { id: string; storedName: string; deletedAt: Date | null; extractionStatus: string; category: string | null; isImportant: boolean }[]) =>
  documents.map((doc) => [doc.id, doc.storedName, doc.deletedAt?.getTime() ?? "", doc.extractionStatus, doc.category ?? "", doc.isImportant].join("|")).sort().join("\n");

/**
 * Why a Warranty contract can only be kept, or null when it can be moved. A
 * cancelled one sends no Reminders, and a Warranty made from it would start
 * to. Cover that is billed regularly is a Contract (#458): an Item has no
 * billing or renewal to keep it in.
 */
export function warrantyContractStays(contract: { status: string; billingFrequency: string | null }): "cancelled" | "recurring" | null {
  if (contract.status !== "ACTIVE") return "cancelled";
  if (contract.billingFrequency != null && contract.billingFrequency !== "ONE_OFF") return "recurring";
  return null;
}

function staysMessage(stays: "cancelled" | "recurring"): string {
  if (stays === "cancelled") return "A cancelled contract can't be moved to items. Keep it as a contract instead.";
  return "Cover that is billed regularly can't be moved to items. Keep it as a contract instead.";
}

// What an Item has no field for goes into its notes. Nothing is cut to make
// room: notes that would run past the limit refuse the move instead.
function itemNotes(contract: MovedContract): string | null {
  const contact = [contract.contactName, contract.contactPhone, contract.contactEmail].filter(Boolean).join(", ");
  const notes = [
    contract.notes,
    contract.contractNumber && `Contract number: ${contract.contractNumber}`,
    contact && `Contact: ${contact}`,
    contract.renewalType === "AUTO_RENEW" && "Renews automatically",
    contract.noticePeriodDays != null && `Notice period: ${contract.noticePeriodDays} days`,
    contract.isTaxDeductible && "Tax deductible",
    contract.vehicle && `Vehicle: ${contract.vehicle.label}`,
  ].filter(Boolean).join("\n");
  if (notes.length > NOTES_MAX) {
    throw new RecordValidationError(`This contract's notes are too long to move. Shorten them by ${notes.length - NOTES_MAX} characters, or keep it as a contract.`);
  }
  return notes || null;
}

// A Snooze still running on the Contract carries on, against the Warranty's
// end date. One that already ended, by the household's day or because a date
// it was set against has changed since, stays ended.
function carriedSnooze(contract: MovedContract, today: CalendarDay) {
  if (!activeSnoozeUntil({ kind: "contract", ...contract }, today)) return {};
  return {
    snoozedUntil: contract.snoozedUntil,
    snoozedFor: snoozeKey({ kind: "warranty", warrantyEndDate: contract.endDate }),
    snoozedById: contract.snoozedById,
  };
}

// A Snooze doesn't touch the Contract's updatedAt, so it is compared by itself.
const snoozeState = (row: { snoozedUntil: Date | null; snoozedFor: string | null }) => `${row.snoozedUntil?.getTime() ?? ""}|${row.snoozedFor ?? ""}`;

// Copies, never moves: the Contract keeps its files while it is in Trash. A
// file that is already missing stays missing; its row is carried over as it is.
async function copyFiles(contract: MovedContract, itemId: string) {
  for (const doc of contract.documents) {
    await documentStoreFor("CONTRACT").copyTo(contract.id, doc.storedName, itemDocumentStore(), itemId).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      console.error(`[contracts] document ${doc.id} has no file to move to the item`);
    });
  }
}

/** Moves a Warranty-category Contract to a new Item with a Warranty. Returns the Item's id. */
export async function moveWarrantyContractToItemCommand(contractId: string, actorId: string): Promise<string> {
  await assertItemsCanonical();
  const contract = typeof contractId === "string" ? await readWarrantyContract(contractId) : null;
  if (!contract) throw new RecordNotFoundError("Contract");
  if (contract.category !== "WARRANTY") throw new RecordValidationError("Only a contract in the warranty category can be moved to items.");
  const stays = warrantyContractStays(contract);
  if (stays) throw new RecordValidationError(staysMessage(stays));
  // The scanned fields waiting to be checked belong to the Contract and have no Item equivalent to carry them to.
  if (contract.extractionPending) throw new RecordValidationError("Check this contract's scanned details first, then move it.");
  const notes = itemNotes(contract);
  const { today } = await getDueContext();

  const itemId = randomUUID();
  const newIds = new Map(contract.documents.map((doc) => [doc.id, randomUUID()]));
  try {
    await copyFiles(contract, itemId);
    await prisma.$transaction(async (tx) => {
      // To Trash only while it is still the Contract that was read: live, a
      // Warranty, unedited, with the same Documents.
      const now = await tx.contract.findFirst({ where: { id: contractId, deletedAt: null, category: "WARRANTY" }, select: { updatedAt: true, snoozedUntil: true, snoozedFor: true } });
      const documents = await tx.document.findMany({ where: { contractId } });
      if (now?.updatedAt.getTime() !== contract.updatedAt.getTime() || snoozeState(now) !== snoozeState(contract)) throw new StaleEditError();
      if (documentsKey(documents) !== documentsKey(contract.documents)) throw new StaleEditError();
      // Out of the retired Category too: restored from Trash, it isn't offered the move again.
      await tx.contract.update({ where: { id: contractId }, data: { deletedAt: new Date(), category: "OTHER" } });

      await tx.item.create({
        data: {
          id: itemId,
          description: contract.title,
          vendor: contract.provider,
          purchaseDate: contract.startDate,
          price: contract.cost,
          currency: contract.currency,
          notes,
          // A Property in Trash isn't linked to, as on the Item form.
          propertyId: contract.property && !contract.property.deletedAt ? contract.propertyId : null,
          createdById: actorId,
          extractionConfirmedAt: contract.extractionConfirmedAt,
          warranty: { create: { endDate: contract.endDate, reminderDaysBefore: contract.reminderDaysBefore, ...carriedSnooze(contract, today) } },
        },
      });
      await tx.itemDocument.createMany({
        data: contract.documents.map((doc) => ({
          id: newIds.get(doc.id) ?? randomUUID(),
          itemId,
          sourceKind: CONTRACT_SOURCE,
          sourceDocumentId: doc.id,
          filename: doc.filename,
          storedName: doc.storedName,
          mimeType: doc.mimeType,
          size: doc.size,
          extractedText: doc.extractedText,
          // Nothing reads the copy again: one still waiting is settled as it stands.
          extractionStatus: doc.extractionStatus === "PENDING" ? "FAILED" : doc.extractionStatus,
          sha256: doc.sha256,
          category: doc.category,
          kind: productKindFromCategory(parseDocumentCategory(doc.category)),
          isImportant: doc.isImportant,
          deletedAt: doc.deletedAt,
          uploadedAt: doc.uploadedAt,
        })),
      });
      // Version chains, once every row exists.
      for (const doc of contract.documents) {
        const supersedesId = doc.supersedesId && newIds.get(doc.supersedesId);
        if (supersedesId) await tx.itemDocument.update({ where: { id: newIds.get(doc.id) }, data: { supersedesId } });
      }
      // Reminders already sent for the end date aren't sent again for the Warranty.
      const sent = await tx.notificationLog.findMany({ where: { ownerType: "CONTRACT", ownerId: contractId, field: "endDate" } });
      await tx.notificationLog.createMany({
        data: sent.map(({ channel, thresholdDays, status, error, sentAt, dueDate }) => ({
          ownerType: "ITEM" as const, ownerId: itemId, field: "warrantyEndDate", channel, thresholdDays, status, error, sentAt, dueDate,
        })),
      });
    });
  } catch (error) {
    // Keep files and rows paired: no Item, so none of its files either.
    await itemDocumentStore().removeAll(itemId).catch((cleanUp) => console.error(`[contracts] couldn't remove the files copied for item ${itemId}`, cleanUp));
    throw error;
  }
  for (const route of ["/contracts", `/contracts/${contractId}`, "/items", "/dashboard", "/documents", "/settings/trash", "/vehicles", "/home", "/calendar"]) revalidatePath(route);
  revalidatePath("/vehicles/[id]", "page");
  return itemId;
}

/** The other answer: the Contract stays a Contract, under Other. Only for one still in the Warranty Category. */
export async function keepWarrantyContractCommand(contractId: string, actorId: string) {
  const contract = typeof contractId === "string" ? await prisma.contract.findFirst({ where: { id: contractId, deletedAt: null }, select: { category: true } }) : null;
  if (!contract) throw new RecordNotFoundError("Contract");
  if (contract.category !== "WARRANTY") throw new RecordValidationError("This contract isn't in the warranty category.");
  await updateContractCommand(contractId, { category: "OTHER" }, actorId);
}
