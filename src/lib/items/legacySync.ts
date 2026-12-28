import { addItemDocumentCommand, deleteItemDocumentCommand } from "@/lib/commands/itemDocuments";
import { createItemCommand, deleteItemCommand, updateItemCommand, type ItemPatch } from "@/lib/commands/items";
import { RecordNotFoundError, type UpdateOptions } from "@/lib/commands/shared";
import { LegacyRecordsRetiredError } from "@/lib/items/canonical";
import { itemInputFromInventory, itemInputFromWarranty } from "@/lib/items/fromLegacyInput";
import type { LegacyRecordKind } from "@/lib/items/legacyRoutes";
import { prisma } from "@/lib/prisma";
import type { ClearablePatch } from "@/lib/validation/fullFormUpdate";
import type { InventoryItemInput } from "@/lib/validation/inventory";
import type { ProductInput } from "@/lib/validation/product";
import { ProductDocumentKind } from "@/generated/prisma/enums";

// #380 — a change made offline before the switch-over is still in the
// device's queue after it, naming a Warranty or an Inventory item by the id
// it had then. Once Items are switched on it is applied to the Item made
// from that record, through the Item commands, instead of being refused.

/**
 * The Item made from a Warranty or Inventory item. `orOwnId` also takes the
 * Item's own id: a file queued with a new record follows the Item this sync
 * just created for it.
 */
async function itemFor(kind: LegacyRecordKind, id: string, orOwnId = false) {
  const legacy = kind === "PRODUCT" ? { legacyProductId: id } : { legacyInventories: { some: { inventoryItemId: id } } };
  const item = await prisma.item.findFirst({
    where: orOwnId ? { OR: [{ id }, legacy] } : legacy,
    select: { id: true, legacyProductId: true, _count: { select: { legacyInventories: true } } },
  });
  if (!item) throw new RecordNotFoundError("Item");
  return item;
}

export async function createItemFromWarranty(input: ProductInput, userId: string) {
  return createItemCommand(itemInputFromWarranty(input), userId);
}

export async function createItemFromInventory(input: InventoryItemInput, userId: string) {
  return createItemCommand(itemInputFromInventory(input), userId);
}

// The fields a Warranty and its Inventory items both hold, where the merged
// Item may show the Inventory item's value (mergeSources.ts).
const SHARED_FIELDS = ["description", "manufacturer", "model", "serialNumber", "purchaseDate", "price", "currency", "notes"] as const;

const sameValue = (a: unknown, b: unknown) =>
  (a instanceof Date ? a.getTime() : (a ?? null)) === (b instanceof Date ? b.getTime() : (b ?? null));

/**
 * The Warranty edit form's fields are the Item's own; its Warranty is kept as
 * it is. The offline form sends every field, as the Warranty held it. On an
 * Item merged with Inventory items a shared field is applied only where the
 * form changed it from the Warranty's own value, so an edit of the end date
 * doesn't put the Warranty's name or blank maker over the Inventory item's.
 */
export async function updateItemFromWarranty(id: string, patch: ClearablePatch<ProductInput>, userId: string, options: UpdateOptions) {
  const item = await itemFor("PRODUCT", id);
  const was = item._count.legacyInventories > 0 ? await prisma.product.findUnique({ where: { id } }) : null;
  if (!was) {
    await updateItemCommand(item.id, patch, userId, options);
    return;
  }
  const changed: ItemPatch = { ...patch };
  for (const field of SHARED_FIELDS) {
    if (sameValue(patch[field], was[field])) delete changed[field];
  }
  await updateItemCommand(item.id, changed, userId, options);
}

/**
 * The Inventory edit form's fields under the Item's names. Its link to a
 * Warranty and its two warranty switches aren't carried (see
 * fromLegacyInput.ts). An Inventory item that was merged into a Warranty's
 * Item is refused: its form would overwrite what the Warranty's side holds.
 */
export async function updateItemFromInventory(id: string, patch: ClearablePatch<InventoryItemInput>, userId: string, options: UpdateOptions) {
  const item = await itemFor("INVENTORY_ITEM", id);
  if (item.legacyProductId) throw new LegacyRecordsRetiredError();
  const fields: ItemPatch = {
    description: patch.label,
    category: patch.category,
    manufacturer: patch.brand,
    model: patch.model,
    serialNumber: patch.serialNumber,
    purchaseDate: patch.purchaseDate,
    price: patch.purchasePrice,
    currency: patch.currency,
    location: patch.location,
    notes: patch.notes,
  };
  await updateItemCommand(item.id, fields, userId, options);
}

/** To Trash, as the stage did when either record behind an Item went to Trash. */
export async function deleteItemFromLegacy(kind: LegacyRecordKind, id: string) {
  await deleteItemCommand((await itemFor(kind, id)).id);
}

/** A file queued with a Warranty's or Inventory item's form. Only a Warranty's photo field is a photo. */
export async function addItemDocumentFromLegacy(kind: LegacyRecordKind, id: string, file: File, fieldName: string) {
  const item = await itemFor(kind, id, true);
  if (kind === "INVENTORY_ITEM") return addItemDocumentCommand(item.id, { file });
  const isPhoto = fieldName === "photoFile";
  return addItemDocumentCommand(item.id, {
    file,
    kind: isPhoto ? ProductDocumentKind.PHOTO : ProductDocumentKind.INVOICE,
    category: isPhoto ? "PHOTO" : "INVOICE",
  });
}

/**
 * A queued delete of a Warranty's or Inventory item's Document: true once
 * the Item's Document it became is in Trash, false when there's no such
 * Document for the caller to fall back on.
 */
export async function deleteItemDocumentFromLegacy(documentId: string): Promise<boolean> {
  const doc = await prisma.itemDocument.findFirst({
    where: { sourceDocumentId: documentId, sourceKind: { in: ["PRODUCT", "INVENTORY_ITEM"] } },
    select: { id: true },
  });
  if (!doc) return false;
  await deleteItemDocumentCommand(doc.id);
  return true;
}
