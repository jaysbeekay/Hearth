import type { Prisma, Product } from "@/generated/prisma/client";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { prisma } from "@/lib/prisma";
import { productRules } from "@/lib/recordFilters";

// #380 — once Items are the household's records, a Warranty is read from
// its Item. Readers written for a Product (Due, Reminders, Needs attention,
// the dashboard, MCP, export) keep their shape: this gives them the Item
// with its Warranty's fields under the names a Product had. The id is the
// Item's.

/** How many Documents not in Trash the record has, for Needs attention's "no document" badge. */
/** A record's Documents that aren't in Trash, counted. */
export const DOCUMENT_COUNT = { select: { documents: { where: { deletedAt: null } } } } as const;

export const ITEM_WARRANTY_INCLUDE = { warranty: true, _count: DOCUMENT_COUNT } as const satisfies Prisma.ItemInclude;
export type ItemWithWarranty = Prisma.ItemGetPayload<{ include: typeof ITEM_WARRANTY_INCLUDE }>;

/** A Warranty's row whichever record owns it: a Product, or an Item shaped like one. */
export type WarrantyRow = Product & { _count: { documents: number } };

// The Item under a Product's field names. The end date, thresholds and
// Snooze are its Warranty's, and empty when it has none.
function itemRow(item: ItemWithWarranty): WarrantyRow {
  const { warranty, ...rest } = item;
  return {
    ...rest,
    warrantyEndDate: warranty?.endDate ?? null,
    reminderDaysBefore: warranty?.reminderDaysBefore ?? null,
    snoozedUntil: warranty?.snoozedUntil ?? null,
    snoozedFor: warranty?.snoozedFor ?? null,
    snoozedById: warranty?.snoozedById ?? null,
  };
}

/** The Item as a Warranty's row, or null when it has no Warranty. */
export function itemWarrantyRow(item: ItemWithWarranty): WarrantyRow | null {
  return item.warranty ? itemRow(item) : null;
}

/**
 * Every Item with a Warranty that isn't in Trash, soonest end date first,
 * narrowed by `where`. Archived Items are included unless `where` says
 * otherwise.
 */
export async function itemWarrantyRows(where: Prisma.ItemWhereInput = {}): Promise<WarrantyRow[]> {
  const items = await prisma.item.findMany({
    where: { AND: [{ deletedAt: null, warranty: { isNot: null } }, where] },
    include: ITEM_WARRANTY_INCLUDE,
    orderBy: { warranty: { endDate: "asc" } },
  });
  return items.flatMap((item) => itemWarrantyRow(item) ?? []);
}

/**
 * Every Item the household still owns (not in Trash, not Archived), with or
 * without a Warranty, in the Items list's order: soonest end date first.
 */
export async function ownedItemRows(): Promise<(WarrantyRow & { category: string | null; location: string | null })[]> {
  const items = await prisma.item.findMany({
    where: { deletedAt: null, archivedAt: null },
    include: ITEM_WARRANTY_INCLUDE,
    orderBy: [{ warranty: { endDate: { sort: "asc", nulls: "last" } } }, { description: "asc" }],
  });
  return items.map((item) => ({ ...itemRow(item), category: item.category, location: item.location }));
}

/** A row with the page it opens when that isn't its Product's page: its Item's. */
export type LinkedWarrantyRow = Product & { href?: string };

const itemLinked = (row: WarrantyRow): LinkedWarrantyRow => ({ ...row, href: `/items/${row.id}` });

/**
 * The household's Warranties, for the dashboard's counts and Housekeeping:
 * every Product not in Trash, or, once Items are switched on, every Item
 * with a Warranty that is neither in Trash nor Archived.
 */
export async function householdWarrantyRows(): Promise<LinkedWarrantyRow[]> {
  if (await itemsAreCanonical()) return (await itemWarrantyRows({ archivedAt: null })).map(itemLinked);
  return prisma.product.findMany({ where: { deletedAt: null }, orderBy: { warrantyEndDate: "asc" } });
}

/**
 * The records whose scanned details still need review (productRules.review):
 * Products, or, once Items are switched on, Items with or without a
 * Warranty, since any Item can be scanned in. An Archived Item is never
 * missing anything.
 */
export async function warrantyRowsToReview(): Promise<LinkedWarrantyRow[]> {
  if (await itemsAreCanonical()) {
    const items = await prisma.item.findMany({
      where: { deletedAt: null, archivedAt: null, extractionPending: true },
      include: ITEM_WARRANTY_INCLUDE,
      orderBy: { warranty: { endDate: "asc" } },
    });
    return items.map((item) => itemLinked(itemRow(item)));
  }
  return prisma.product.findMany({ where: productRules.review.where, orderBy: { warrantyEndDate: "asc" } });
}

/**
 * The live Items behind ids a browser remembered, keyed by the remembered
 * id: an Item's own id, or the id of the Product or Inventory item it was
 * made from, which is what was remembered before Items were switched on.
 */
export async function itemsByRememberedId(ids: string[]): Promise<Map<string, { id: string; description: string }>> {
  const items = await prisma.item.findMany({
    where: {
      deletedAt: null,
      OR: [{ id: { in: ids } }, { legacyProductId: { in: ids } }, { legacyInventories: { some: { inventoryItemId: { in: ids } } } }],
    },
    select: { id: true, description: true, legacyProductId: true, legacyInventories: { select: { inventoryItemId: true } } },
  });
  const byId = new Map<string, { id: string; description: string }>();
  for (const item of items) {
    const known = [item.id, item.legacyProductId, ...item.legacyInventories.map((link) => link.inventoryItemId)];
    for (const id of ids) if (known.includes(id)) byId.set(id, { id: item.id, description: item.description });
  }
  return byId;
}
