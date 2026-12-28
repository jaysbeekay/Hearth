import { redirect } from "next/navigation";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { prisma } from "@/lib/prisma";

// #380 — once Items are switched on, the Warranty and Inventory pages give
// way to the Item pages. A link saved before (a bookmark, a Reminder email,
// a browser's history) still lands on the same record: its Item.

export type LegacyRecordKind = "PRODUCT" | "INVENTORY_ITEM";

type SearchParams = Record<string, string | string[] | undefined>;

function withQuery(path: string, params: SearchParams = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const entry of Array.isArray(value) ? value : [value]) if (entry !== undefined) query.append(key, entry);
  }
  const text = query.toString();
  return text ? `${path}?${text}` : path;
}

/**
 * Where a Warranty's or Inventory item's page has moved to, or null while
 * Items aren't switched on. With an id it's the page of the Item made from
 * that record (`suffix` is "/edit" for its edit form); an id no Item was made
 * from goes to the list, as does no id at all. `params` are carried over, so
 * a filtered list stays filtered.
 */
export async function itemRouteFor(
  kind: LegacyRecordKind,
  target: { id?: string; suffix?: string; params?: SearchParams } = {},
): Promise<string | null> {
  if (!(await itemsAreCanonical())) return null;
  if (target.id === undefined) return withQuery("/items", target.params);
  const item = await prisma.item.findFirst({
    where: kind === "PRODUCT" ? { legacyProductId: target.id } : { legacyInventories: { some: { inventoryItemId: target.id } } },
    select: { id: true },
  });
  return item ? `/items/${item.id}${target.suffix ?? ""}` : "/items";
}

/** Sends a Warranty or Inventory page to its Item page once Items are switched on; returns otherwise. */
export async function redirectToItems(kind: LegacyRecordKind, target: { id?: string; suffix?: string; params?: SearchParams } = {}) {
  const route = await itemRouteFor(kind, target);
  if (route) redirect(route);
}

/** The Add pages: a Warranty starts the Item form with its Warranty section on. */
export async function redirectToAddItem(kind: LegacyRecordKind) {
  if (await itemsAreCanonical()) redirect(kind === "PRODUCT" ? "/items/new?warranty=1" : "/items/new");
}
