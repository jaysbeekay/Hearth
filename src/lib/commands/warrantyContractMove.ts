import { randomUUID } from "crypto";
import fs from "fs/promises";
import path from "path";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { documentStoreFor, itemDocumentStore } from "@/lib/storage";
import { assertItemsCanonical } from "@/lib/items/canonical";
import { RecordNotFoundError, RecordValidationError, StaleEditError } from "@/lib/commands/shared";
import { formatCurrency } from "@/lib/utils";

// #458 — the Warranty Contract Category is retired: a warranty is kept on an
// Item. This moves one such Contract across, when someone asks for it.
//
// The Item takes the Contract's title, provider, dates, cost, notes, Property
// link, Reminder settings and a copy of every Document (versions and Trash
// included). What an Item has no field for (contract number, contact,
// recurring billing) is written into its notes. The Contract then goes to
// Trash, not away, so the move can be undone for as long as Trash keeps it.

/** The sourceKind of an Item Document copied from a Contract's Document. */
export const CONTRACT_SOURCE = "CONTRACT";

const NOTES_MAX = 5000;

type MovedContract = NonNullable<Awaited<ReturnType<typeof readWarrantyContract>>>;

function readWarrantyContract(id: string) {
  return prisma.contract.findFirst({
    where: { id, deletedAt: null },
    include: { documents: { orderBy: { uploadedAt: "asc" } } },
  });
}

// One-off cover's cost is the Item's price. Recurring cover has no price to
// give, so what it costs is kept in the notes.
function itemNotes(contract: MovedContract): string | null {
  const recurring = contract.cost != null && contract.billingFrequency != null && contract.billingFrequency !== "ONE_OFF";
  const contact = [contract.contactName, contract.contactPhone, contract.contactEmail].filter(Boolean).join(", ");
  const lines = [
    contract.notes,
    contract.contractNumber && `Contract number: ${contract.contractNumber}`,
    contact && `Contact: ${contact}`,
    recurring && `Cost: ${formatCurrency(contract.cost ?? 0, contract.currency)} ${contract.billingFrequency?.toLowerCase()}`,
  ].filter(Boolean);
  return lines.length > 0 ? lines.join("\n").slice(0, NOTES_MAX) : null;
}

// Copies, never moves: the Contract keeps its files while it is in Trash. A
// file that is already missing stays missing; its row is carried over as it is.
async function copyFiles(contract: MovedContract, itemId: string) {
  const from = documentStoreFor("CONTRACT").dir(contract.id);
  const to = itemDocumentStore().dir(itemId);
  await fs.mkdir(to, { recursive: true });
  for (const doc of contract.documents) {
    const name = path.basename(doc.storedName);
    await fs.copyFile(path.join(from, name), path.join(to, name)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      console.error(`[contracts] document ${doc.id} has no file to move to the item`);
    });
  }
}

/** Moves a Warranty-category Contract to a new Item with a Warranty. Returns the Item's id. */
export async function moveWarrantyContractToItemCommand(contractId: string, actorId: string): Promise<string> {
  await assertItemsCanonical();
  const contract = await readWarrantyContract(contractId);
  if (!contract) throw new RecordNotFoundError("Contract");
  if (contract.category !== "WARRANTY") throw new RecordValidationError("Only a contract in the warranty category can be moved to items.");

  const itemId = randomUUID();
  const oneOff = contract.billingFrequency == null || contract.billingFrequency === "ONE_OFF";
  const newIds = new Map(contract.documents.map((doc) => [doc.id, randomUUID()]));
  try {
    await copyFiles(contract, itemId);
    await prisma.$transaction(async (tx) => {
      // To Trash only while it is still the Contract that was read: live, a
      // Warranty, unedited, with the same Documents.
      const now = await tx.contract.findFirst({ where: { id: contractId, deletedAt: null, category: "WARRANTY" }, select: { updatedAt: true } });
      const documents = await tx.document.count({ where: { contractId } });
      if (now?.updatedAt.getTime() !== contract.updatedAt.getTime() || documents !== contract.documents.length) throw new StaleEditError();
      await tx.contract.update({ where: { id: contractId }, data: { deletedAt: new Date() } });

      await tx.item.create({
        data: {
          id: itemId,
          description: contract.title,
          vendor: contract.provider,
          purchaseDate: contract.startDate,
          price: oneOff ? contract.cost : null,
          currency: contract.currency,
          notes: itemNotes(contract),
          propertyId: contract.propertyId,
          createdById: actorId,
          extractionPending: contract.extractionPending,
          extractionConfirmedAt: contract.extractionConfirmedAt,
          warranty: { create: { endDate: contract.endDate, reminderDaysBefore: contract.reminderDaysBefore } },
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
    await itemDocumentStore().removeAll(itemId);
    throw error;
  }
  for (const route of ["/contracts", `/contracts/${contractId}`, "/items", "/dashboard", "/documents", "/settings/trash"]) revalidatePath(route);
  return itemId;
}
