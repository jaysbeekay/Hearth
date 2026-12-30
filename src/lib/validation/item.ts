import { z } from "zod";
import { capAmounts } from "@/lib/validation/amounts";
import { INVENTORY_ITEM_CATEGORIES } from "@/lib/validation/inventory";
import { productBaseSchema } from "@/lib/validation/product";

const emptyToUndefined = (val: unknown) =>
  val == null || (typeof val === "string" && val.trim() === "") ? undefined : val;

// #380 — an Item: what the household owns, with an optional Warranty (ADR
// 0001). The Item's own fields are the Product's, plus the category and
// location an Inventory item had. `hasWarranty` says whether it has a
// Warranty at all: one with no end date is still a Warranty, missing its
// key detail (GLOSSARY.md). The warranty* fields and reminderDaysBefore
// belong to the Warranty and need one.
export const itemBaseSchema = productBaseSchema.extend({
  category: z.preprocess(emptyToUndefined, z.enum(INVENTORY_ITEM_CATEGORIES).optional()),
  location: z.preprocess(emptyToUndefined, z.string().trim().max(100).optional()),
  hasWarranty: z.coerce.boolean().default(false),
  warrantyRegistered: z.coerce.boolean().default(false),
  warrantyExtended: z.coerce.boolean().default(false),
});

type ItemDates = { purchaseDate?: Date; warrantyEndDate?: Date };
const datesInOrder = (data: ItemDates) =>
  !data.purchaseDate || !data.warrantyEndDate || data.warrantyEndDate >= data.purchaseDate;
const dateOrderIssue = { message: "Warranty end date can't be before the purchase date.", path: ["warrantyEndDate"] };

export const itemSchema = itemBaseSchema.overwrite(capAmounts("price")).refine(datesInOrder, dateOrderIssue);

// An edit form that sent no currency: the price is rounded by the update
// command, to the currency the Item already has, not here to the default.
export const itemUncappedSchema = itemBaseSchema.refine(datesInOrder, dateOrderIssue);

// A partial update: only the fields given are written. The three switches
// carry no default here, so a patch that leaves `hasWarranty` out keeps the
// Warranty instead of removing it. `currency` still defaults, as in
// productPatchSchema: parse a patch with parseNamedPatch, which drops the
// keys the caller didn't name.
const optionalSwitch = z.coerce.boolean().optional();
export const itemPatchSchema = itemBaseSchema
  .partial()
  .extend({ hasWarranty: optionalSwitch, warrantyRegistered: optionalSwitch, warrantyExtended: optionalSwitch })
  .refine(datesInOrder, dateOrderIssue);

export type ItemInput = z.infer<typeof itemSchema>;
