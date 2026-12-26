import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { capAmount } from "@/lib/currencies";
import {
  assertNotStale,
  deleteFromTrash,
  PurgeFilesPendingError,
  RecordNotFoundError,
  RecordValidationError,
  updateUnlessStale,
  type PurgeOptions,
  type UpdateOptions,
} from "@/lib/commands/shared";
import { assertLinksLive, newLinks } from "@/lib/commands/links";
import { assertItemsCanonical } from "@/lib/items/canonical";
import { clearNotificationLogs } from "@/lib/notifications/logs";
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

export type ItemPatch = ClearablePatch<ItemInput>;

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
      data: { ...item, createdById: actorId, warranty: hasWarranty ? { create: warranty } : undefined },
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
  await assertItemsCanonical();
  const { item, hasWarranty, warranty } = itemFields(patch);
  await prisma.$transaction(async (tx) => {
    const existing = await findItem(id, tx);
    if (existing.deletedAt) throw new RecordNotFoundError("Item");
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
  });
  revalidateItem(id);
  return { id };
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
// scan-review rows go with the row; the files and the Reminder log aren't
// FK-linked, so they're removed straight after: the log first, then the
// files. If the files can't be removed the delete still happened, and the
// document-store reconciliation sweeps them (PurgeFilesPendingError).
export async function purgeItem(id: string, options: PurgeOptions = {}) {
  await assertItemsCanonical();
  await deleteFromTrash(
    "Item",
    options,
    (inTrash) => prisma.item.deleteMany({ where: { id, ...inTrash } }),
    () => prisma.item.findUnique({ where: { id }, select: { deletedAt: true } }),
  );
  await clearNotificationLogs("ITEM", id);
  try {
    await removeItemDocumentFiles(id);
  } catch (error) {
    console.error("[items] item %s deleted, but removing its files failed; reconciliation will sweep them", id, error);
    throw new PurgeFilesPendingError(error);
  }
}
