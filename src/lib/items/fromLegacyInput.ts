import type { InventoryItemInput } from "@/lib/validation/inventory";
import { itemSchema, type ItemInput } from "@/lib/validation/item";
import type { ProductInput } from "@/lib/validation/product";

// #380 — once Items are switched on, what used to make a Warranty or an
// Inventory item (an approved import, a write queued offline before the
// switch-over) makes an Item. The field mapping is the stage's own
// (syncLegacyItem.ts): a Warranty is an Item with a Warranty, an Inventory
// item one without.

/** A Warranty's validated input as an Item with a Warranty. */
export function itemInputFromWarranty(input: ProductInput): ItemInput {
  return itemSchema.parse({ ...input, hasWarranty: true });
}

/**
 * An Inventory item's validated input as an Item without a Warranty. Its link
 * to a Warranty and its two warranty switches have no place on such an Item,
 * as in the stage (syncLegacyItem.ts).
 */
export function itemInputFromInventory(input: InventoryItemInput): ItemInput {
  return itemSchema.parse({
    description: input.label,
    category: input.category,
    manufacturer: input.brand,
    model: input.model,
    serialNumber: input.serialNumber,
    purchaseDate: input.purchaseDate,
    price: input.purchasePrice,
    currency: input.currency,
    location: input.location,
    notes: input.notes,
    hasWarranty: false,
  });
}
