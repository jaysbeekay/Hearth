import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { getDueContext } from "@/lib/appSettings";
import { ProductListClient } from "@/components/ProductListClient";
import { itemCutoverReadiness } from "@/lib/items/cutoverReadiness";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { archivedItemRows, itemListCounts, itemListRows } from "@/lib/items/itemList";
import { loadDueSelection } from "@/lib/listDue";
import { isModuleEnabled } from "@/lib/modules/enablement";
import { prisma } from "@/lib/prisma";
import { canWrite } from "@/lib/readOnly";
import { parseListFilters } from "@/lib/recordFilters";
import { restorableFromTrash } from "@/lib/trash";
import { getUserPreferences } from "@/lib/userPreferences";

export const metadata: Metadata = { title: "Items" };

function first(value: string | string[] | undefined): string | undefined {
  return (Array.isArray(value) ? value[0] : value) || undefined;
}

// #380 — the Items list: the Warranties list with Items as its rows, with
// or without a Warranty. Open once Items are switched on; before that, only
// as the hidden preview. Items are always on (ADR 0001), so no module gates it.
export default async function ItemsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const canonical = await itemsAreCanonical();
  if (!canonical && (process.env.ITEMS_PREVIEW !== "1" || !(await itemCutoverReadiness()).ready)) redirect("/products");

  const params = await searchParams;
  const q = first(params.q);
  const filters = parseListFilters(params);
  // The Due policy decides the filter, the counts and every row's badge (ADR 0002).
  const due = await getDueContext(new Date());
  const dueSelection = await loadDueSelection(["warranty"], due);

  const [items, archived, counts, { dateFormat, region }, session, trashCount, inventoryModule] = await Promise.all([
    itemListRows(q, filters, dueSelection),
    archivedItemRows(q),
    itemListCounts(q, filters, dueSelection),
    getUserPreferences(),
    auth(),
    prisma.item.count({ where: restorableFromTrash() }),
    isModuleEnabled("INVENTORY"),
  ]);

  return (
    <ProductListClient
      items
      products={items}
      inventoryEnabled={false}
      counts={counts}
      due={due}
      filters={filters}
      q={q}
      dateFormat={dateFormat}
      region={region}
      // The preview still adds through the Inventory module.
      canWrite={(canonical || inventoryModule) && canWrite(session)}
      trashCount={trashCount}
      archived={archived}
    />
  );
}
