import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { capAmount } from "@/lib/currencies";
import {
  assertNotStale,
  deleteFromTrash,
  PurgeFilesPendingError,
  RecordNotFoundError,
  RecordValidationError,
  updateLiveUnlessStale,
  updateUnlessStale,
  type PurgeOptions,
  type UpdateOptions,
} from "@/lib/commands/shared";
import { assertLinksLive, newLinks } from "@/lib/commands/links";
import type { ProductReviewCorrections } from "@/lib/commands/products";
import { assertSnoozeLength } from "@/lib/commands/snooze";
import type { CalendarDay } from "@/lib/duePolicy";
import { logExtractionConfirmed } from "@/lib/documents/extractionAudit";
import { assertItemsCanonical } from "@/lib/items/canonical";
import { deleteLegacyOriginal, removeLegacyOriginalFile, type LegacyOriginalFile } from "@/lib/items/legacyDocumentOriginals";
import { clearNotificationLogs } from "@/lib/notifications/logs";
import { dayToDate } from "@/lib/notifications/reminderSchedule";
import { snoozeKey } from "@/lib/snooze";
import { removeItemDocumentFiles } from "@/lib/storage";
import type { ClearablePatch } from "@/lib/validation/fullFormUpdate";
import type { ItemInput } from "@/lib/validation/item";
import type { Item, Prisma, Warranty } from "@/generated/prisma/client";

// #380 — record commands for Items, as for Products in commands/products.ts
// (ADR 0003): once Items are the household's records, every write to `item`
// and its `warranty` goes through here. Until the switch-over turns
// `items.canonical` on, each command refuses (assertItemsCanonical): the
// Item tables are then only the staged mirror of Products and Inventory
// items, and a direct write would be undone by the next mirror.
//
// An Item in Trash is read-only until it's restored. Its Property link is
// checked as a Product's is (links.ts). Callers own sign-in, role checks
// and Zod parsing.

type Tx = Prisma.TransactionClient;
type ItemWithWarranty = Item & { warranty: Warranty | null };

/** Scan-review bookkeeping a create or update can set alongside the input, as for a Product. */
export interface ItemExtractionFields {
  extractionPending?: boolean;
  extractionConfirmedAt?: Date | null;
}

export type ItemPatch = ClearablePatch<ItemInput> & ItemExtractionFields;

/** The fields a field-level scan review can correct: a Product's (#331). */
export type ItemReviewCorrections = ProductReviewCorrections;

async function findItem(id: string, db: Pick<Tx, "item"> = prisma): Promise<ItemWithWarranty> {
  const item = await db.item.findUnique({ where: { id }, include: { warranty: true } });
  if (!item) throw new RecordNotFoundError("Item");
  return item;
}

function revalidateItem(id: string) {
  revalidatePath("/items");
  revalidatePath(`/items/${id}`);
  revalidatePath("/dashboard");
}

// The Item's own columns of an input or patch; the rest belong to its Warranty.
function itemFields<T extends ItemPatch>(patch: T) {
  const { hasWarranty, warrantyEndDate, reminderDaysBefore, warrantyRegistered, warrantyExtended, ...item } = patch;
  const warranty = { endDate: warrantyEndDate, reminderDaysBefore, registered: warrantyRegistered, extended: warrantyExtended };
  return { item, hasWarranty, warranty };
}

const given = (fields: object) => Object.values(fields).some((value) => value !== undefined && value !== null && value !== false);

function assertDateOrder(purchaseDate: Date | null | undefined, warrantyEndDate: Date | null | undefined) {
  if (purchaseDate && warrantyEndDate && warrantyEndDate < purchaseDate) {
    throw new RecordValidationError("Warranty end date can't be before the purchase date.");
  }
}

export async function createItemCommand(
  input: ItemInput,
  actorId: string,
  extra?: ItemExtractionFields,
  // Runs in the create's transaction; throwing rolls the new Item back.
  alsoInTransaction?: (tx: Tx, created: { id: string }) => Promise<unknown>,
) {
  await assertItemsCanonical();
  const { item, hasWarranty, warranty } = itemFields(input);
  if (!hasWarranty && given(warranty)) throw new RecordValidationError("Add a warranty to set its details.");
  assertDateOrder(input.purchaseDate, input.warrantyEndDate);
  const created = await prisma.$transaction(async (tx) => {
    await assertLinksLive(item, tx);
    const row = await tx.item.create({
      data: { ...item, ...extra, createdById: actorId, warranty: hasWarranty ? { create: warranty } : undefined },
    });
    if (alsoInTransaction) await alsoInTransaction(tx, row);
    return row;
  });
  revalidateItem(created.id);
  return created;
}

// Partial patch: keys left out (or undefined) are not written, and a `null`
// clears the field. `hasWarranty: true` gives the Item a Warranty,
// `false` removes it (and its Snooze); left out, the Warranty is kept as
// it is. A Warranty's fields can only be set on an Item that has one.
export async function updateItemCommand(id: string, patch: ItemPatch, actorId: string, options: UpdateOptions = {}) {
  await writeItem(id, actorId, options, { patch });
  return { id };
}

interface ItemWrite {
  // The patch, or a function that works it out inside the transaction.
  patch: ItemPatch | ((tx: Tx) => Promise<ItemPatch>);
  // More writes that must land with the patch or not at all.
  alsoInTransaction?: (tx: Tx) => Promise<unknown>;
}

// The one write behind every update, as writeProduct. Everything in here
// must use `tx`, never the global `prisma`.
async function writeItem(id: string, actorId: string, options: UpdateOptions, write: ItemWrite) {
  await assertItemsCanonical();
  await prisma.$transaction(async (tx) => {
    const existing = await findItem(id, tx);
    if (existing.deletedAt) throw new RecordNotFoundError("Item");
    const { item, hasWarranty, warranty } = itemFields(typeof write.patch === "function" ? await write.patch(tx) : write.patch);
    // Stale first, so a stale offline replay is reported as stale.
    assertNotStale(existing, options.baseUpdatedAt);
    const keepsWarranty = hasWarranty ?? Boolean(existing.warranty);
    if (!keepsWarranty && given(warranty)) throw new RecordValidationError("Add a warranty to set its details.");
    // Only when the patch moves a date, as for a Product: an Item whose
    // stored dates are already out of order (the merge takes them from two
    // records) can still have its other fields edited.
    if (item.purchaseDate !== undefined || warranty.endDate !== undefined) {
      assertDateOrder(
        item.purchaseDate === undefined ? existing.purchaseDate : item.purchaseDate,
        !keepsWarranty ? null : warranty.endDate === undefined ? existing.warranty?.endDate : warranty.endDate,
      );
    }
    const amount = item.price == null ? {} : { price: capAmount(item.price, item.currency ?? existing.currency) };
    await assertLinksLive(newLinks(item, existing), tx);
    await updateUnlessStale(options.baseUpdatedAt, (guard) =>
      tx.item.updateMany({ where: { id, deletedAt: null, ...guard }, data: { ...item, ...amount, updatedById: actorId } }),
    );
    if (!keepsWarranty) {
      await tx.warranty.deleteMany({ where: { itemId: id } });
    } else {
      // registered and extended have no "cleared" state: a null is false.
      const data = { ...warranty, registered: warranty.registered ?? undefined, extended: warranty.extended ?? undefined };
      await tx.warranty.upsert({ where: { itemId: id }, create: { itemId: id, ...data }, update: data });
    }
    if (write.alsoInTransaction) await write.alsoInTransaction(tx);
  });
  revalidateItem(id);
}

// Confirm details and field-level scan review, as
// confirmProductExtractionCommand. A correction to the Warranty's end date
// on an Item with no Warranty is refused, as in any update.
export async function confirmItemExtractionCommand(
  id: string,
  corrections: ItemReviewCorrections | ((pendingFieldNames: ReadonlySet<string>) => ItemReviewCorrections),
  actorId: string,
  // The Item's updatedAt when the reviewer loaded it: refused if it has
  // changed since, so a review can't overwrite someone else's newer edit.
  options: UpdateOptions = {},
) {
  const reviewedAt = new Date();
  const pendingWhere = { ownerType: "ITEM" as const, ownerId: id, reviewedAt: null };
  let reviewedFieldNames: string[] = [];
  await writeItem(id, actorId, options, {
    patch: async (tx) => {
      const pending = await tx.extractionReviewField.findMany({ where: pendingWhere, select: { fieldName: true } });
      reviewedFieldNames = pending.map((field) => field.fieldName);
      const reviewed = typeof corrections === "function" ? corrections(new Set(reviewedFieldNames)) : corrections;
      return { ...reviewed, extractionPending: false, extractionConfirmedAt: reviewedAt };
    },
    alsoInTransaction: (tx) =>
      tx.extractionReviewField.updateMany({ where: pendingWhere, data: { reviewedAt, reviewedById: actorId } }),
  });
  // Only a confirmation that reviewed pending fields is logged, after it has
  // committed; the log never throws (see logExtractionConfirmed).
  if (reviewedFieldNames.length > 0) await logExtractionConfirmed({ ownerType: "ITEM", ownerId: id, actorId, fieldNames: reviewedFieldNames });
  return { id };
}

// #354 — Snooze and Unsnooze of an Item's Warranty, as for a Product in
// commands/snooze.ts. The Snooze lives on the Warranty row, so it isn't an
// edit to the Item: `updatedAt` and `updatedById` stay as they are. The key
// is the one a Product's Snooze has ("warranty:<end day>"), so a Snooze
// carried over at the switch-over keeps running, and a later change to the
// end date ends it. The key is read and written in one transaction, so it
// is of the end date the write lands on.
type WarrantySnooze = Pick<Warranty, "snoozedUntil" | "snoozedFor" | "snoozedById">;

async function writeWarrantySnooze(id: string, data: (key: string) => WarrantySnooze) {
  await assertItemsCanonical();
  await prisma.$transaction(async (tx) => {
    const item = await findItem(id, tx);
    if (item.deletedAt) throw new RecordNotFoundError("Item");
    if (!item.warranty) throw new RecordValidationError("This item has no warranty to snooze.");
    const key = snoozeKey({ kind: "warranty", warrantyEndDate: item.warranty.endDate });
    await tx.warranty.update({ where: { itemId: id }, data: data(key) });
  });
  revalidateItem(id);
  revalidatePath("/calendar");
}

/** Snoozes the Item's Warranty until `until`, the day it comes back (tomorrow at the earliest). */
export async function snoozeItemWarrantyCommand(id: string, until: CalendarDay, today: CalendarDay, actorId: string) {
  assertSnoozeLength(today, until);
  await writeWarrantySnooze(id, (key) => ({ snoozedUntil: dayToDate(until), snoozedFor: key, snoozedById: actorId }));
}

export async function unsnoozeItemWarrantyCommand(id: string) {
  await writeWarrantySnooze(id, () => ({ snoozedUntil: null, snoozedFor: null, snoozedById: null }));
}

// Soft delete: the Item goes to Trash with its Warranty and Documents.
// Deleting one already in Trash keeps its original Trash date.
export async function deleteItemCommand(id: string) {
  await assertItemsCanonical();
  const { count } = await prisma.item.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date() } });
  if (count === 0) await findItem(id);
  revalidateItem(id);
  revalidatePath("/settings/trash");
}

// #355 — Archive: the household no longer has the Item (sold, given away,
// thrown out). Not Trash: the Item stays viewable with its Documents, but
// leaves the list, Needs attention and Reminders, which read only Items that
// aren't Archived. Set deliberately, cleared by unarchiveItemCommand. An Item
// in Trash can't be archived or unarchived until it's restored; archiving an
// already Archived one keeps its original date.
async function findLiveItem(id: string) {
  const item = await findItem(id);
  if (item.deletedAt) throw new RecordNotFoundError("Item");
  return item;
}

export async function archiveItemCommand(id: string, actorId: string, options: UpdateOptions = {}) {
  await assertItemsCanonical();
  await updateLiveUnlessStale(
    options.baseUpdatedAt,
    (guard) =>
      prisma.item.updateMany({
        where: { id, deletedAt: null, archivedAt: null, ...guard },
        data: { archivedAt: new Date(), updatedById: actorId },
      }),
    () => findLiveItem(id),
  );
  revalidateItem(id);
}

export async function unarchiveItemCommand(id: string, actorId: string, options: UpdateOptions = {}) {
  await assertItemsCanonical();
  await updateLiveUnlessStale(
    options.baseUpdatedAt,
    (guard) =>
      prisma.item.updateMany({
        where: { id, deletedAt: null, archivedAt: { not: null }, ...guard },
        data: { archivedAt: null, updatedById: actorId },
      }),
    () => findLiveItem(id),
  );
  revalidateItem(id);
}

export async function restoreItemCommand(id: string) {
  await assertItemsCanonical();
  const { count } = await prisma.item.updateMany({ where: { id }, data: { deletedAt: null } });
  if (count === 0) throw new RecordNotFoundError("Item");
  revalidateItem(id);
  revalidatePath("/settings/trash");
}

export async function permanentlyDeleteItemCommand(id: string) {
  await purgeItem(id);
  revalidatePath("/items");
  revalidatePath("/dashboard");
  revalidatePath("/settings/trash");
}

// The row-and-files part of a permanent delete, with no revalidation, so
// Trash retention can call it from a page render. Only an Item in Trash is
// deleted (deleteFromTrash, #534). Its Warranty, Document rows and
// scan-review rows go with the row, and so do the original rows of Documents
// that came from a Warranty or an Inventory item, as when one Document is
// deleted permanently. The files and the Reminder log aren't FK-linked, so
// they're removed straight after: the log first, then the files. If the
// files can't be removed the delete still happened, and the document-store
// reconciliation sweeps them (PurgeFilesPendingError).
export async function purgeItem(id: string, options: PurgeOptions = {}) {
  await assertItemsCanonical();
  const originals: LegacyOriginalFile[] = [];
  await deleteFromTrash(
    "Item",
    options,
    (inTrash) =>
      prisma.$transaction(async (tx) => {
        const documents = await tx.itemDocument.findMany({ where: { itemId: id }, select: { sourceKind: true, sourceDocumentId: true } });
        const removed = await tx.item.deleteMany({ where: { id, ...inTrash } });
        if (removed.count === 0) return removed;
        for (const doc of documents) {
          const original = await deleteLegacyOriginal(doc.sourceKind, doc.sourceDocumentId, tx);
          if (original) originals.push(original);
        }
        return removed;
      }),
    () => prisma.item.findUnique({ where: { id }, select: { deletedAt: true } }),
  );
  await clearNotificationLogs("ITEM", id);
  try {
    await removeItemDocumentFiles(id);
    for (const original of originals) await removeLegacyOriginalFile(original);
  } catch (error) {
    console.error("[items] item %s deleted, but removing its files failed; reconciliation will sweep them", id, error);
    throw new PurgeFilesPendingError(error);
  }
}
