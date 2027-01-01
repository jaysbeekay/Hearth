import { addItemDocumentCommand, deleteItemDocumentCommand } from "@/lib/commands/itemDocuments";
import { createItemCommand, deleteItemCommand, updateItemCommand, type ItemExtractionFields, type ItemPatch } from "@/lib/commands/items";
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

export async function createItemFromWarranty(input: ProductInput, userId: string, extra?: ItemExtractionFields) {
  return createItemCommand(itemInputFromWarranty(input), userId, extra);
}

/**
 * A new Inventory item linked to a Warranty is refused: the Warranty is an
 * Item of its own now, and this would add a second Item for the same thing.
 */
export async function createItemFromInventory(input: InventoryItemInput, userId: string) {
  if (input.warrantyProductId) throw new LegacyRecordsRetiredError();
  return createItemCommand(itemInputFromInventory(input), userId);
}

/**
 * An Item made from a Warranty together with Inventory items holds a mix of
 * their values (mergeSources.ts), so a change queued against just one of
 * those records can't be applied to it without overwriting, or deleting, the
 * other's side. It is refused, and the device keeps it as failed, for the
 * person to redo on the Item.
 */
function refuseIfShared(item: { legacyProductId: string | null; _count: { legacyInventories: number } }) {
  if (item.legacyProductId && item._count.legacyInventories > 0) throw new LegacyRecordsRetiredError();
}

/** The Warranty edit form's fields are the Item's own; its Warranty is kept as it is. */
export async function updateItemFromWarranty(
  id: string,
  patch: ClearablePatch<ProductInput> & ItemExtractionFields,
  userId: string,
  options: UpdateOptions,
) {
  const item = await itemFor("PRODUCT", id);
  refuseIfShared(item);
  return updateItemCommand(item.id, patch, userId, options);
}

/**
 * The Assistant's change to a Warranty. It read the Item itself, by its own
 * id or the id its Warranty had before, and names only the fields it changes,
 * so it applies to an Item made from several records too.
 */
export async function updateItemFromAssistant(id: string, patch: ClearablePatch<ProductInput>, userId: string) {
  const item = await prisma.item.findFirst({ where: { OR: [{ id }, { legacyProductId: id }], deletedAt: null }, select: { id: true } });
  if (!item) throw new RecordNotFoundError("Item");
  await updateItemCommand(item.id, patch, userId, {});
}

/**
 * The Inventory edit form's fields under the Item's names. Its two warranty
 * switches aren't carried (see fromLegacyInput.ts). An edit that links it to
 * a Warranty is refused, as a new one is.
 */
export async function updateItemFromInventory(id: string, patch: ClearablePatch<InventoryItemInput>, userId: string, options: UpdateOptions) {
  const item = await itemFor("INVENTORY_ITEM", id);
  refuseIfShared(item);
  if (patch.warrantyProductId) throw new LegacyRecordsRetiredError();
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

/** To Trash. Deleting one of several records behind an Item is refused: the others weren't deleted. */
export async function deleteItemFromLegacy(kind: LegacyRecordKind, id: string) {
  const item = await itemFor(kind, id);
  refuseIfShared(item);
  await deleteItemCommand(item.id);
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
 * Document for the caller to fall back on. As before the switch-over, the
 * Document must be of the kind, and on the record, the delete names.
 */
export async function deleteItemDocumentFromLegacy(
  documentId: string,
  scope: { kind?: LegacyRecordKind; parentId?: string } = {},
): Promise<boolean> {
  const kinds: LegacyRecordKind[] = scope.kind ? [scope.kind] : ["PRODUCT", "INVENTORY_ITEM"];
  const owners = scope.parentId
    ? { OR: [{ legacyProductId: scope.parentId }, { legacyInventories: { some: { inventoryItemId: scope.parentId } } }] }
    : undefined;
  const doc = await prisma.itemDocument.findFirst({
    where: { sourceDocumentId: documentId, sourceKind: { in: kinds }, item: owners },
    select: { id: true },
  });
  if (!doc) return false;
  await deleteItemDocumentCommand(doc.id);
  return true;
}
