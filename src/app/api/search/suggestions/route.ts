import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getEnabledModuleKeys } from "@/lib/modules/enablement";
import { getUserPreferences } from "@/lib/userPreferences";
import { loadDueRecords } from "@/lib/loadDueRecords";
import { attentionRows, buildDueEntryItems, buildExtractionReviewItems, groupAttentionItems } from "@/lib/needsAttention";
import { contractRules } from "@/lib/recordFilters";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { itemsByRememberedId, warrantyRowsToReview } from "@/lib/items/warrantyRows";
import { parseRecentParam, type RecentKind } from "@/lib/recentRecords";
import { attentionSuggestions, orderRecent, RECENT_KIND_LABELS } from "@/lib/searchSuggestions";
import type { SearchResult } from "@/app/api/search/route";

// #366 — what Search shows before anything is typed: the records this
// browser opened last (`?recent=kind:id,…`, kept locally) with their current
// titles, and the first few Due rows from the dashboard's Needs attention.
export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const recent = parseRecentParam(request.nextUrl.searchParams.get("recent"));
  const enabled = await getEnabledModuleKeys();
  const idsOf = (kind: RecentKind) => recent.filter((r) => r.kind === kind).map((r) => r.id);
  // Once Items are switched on (#380) a Warranty and an Inventory item are both an Item.
  const items = await itemsAreCanonical();
  const found = (kind: RecentKind, rows: { id: string; title: string; href?: string }[]) =>
    rows.map(
      (row): SearchResult => ({
        id: row.id,
        title: row.title,
        subtitle: RECENT_KIND_LABELS.get(kind),
        href: row.href ?? hrefFor(kind, row.id),
        group: kind,
      }),
    );
  // The remembered id stays the row's id, so it keeps its place in the list.
  const recentItems = async (kind: RecentKind) => {
    const byId = await itemsByRememberedId(idsOf(kind));
    return found(kind, [...byId].map(([id, item]) => ({ id, title: item.description, href: `/items/${item.id}` })));
  };
  const none = Promise.resolve([] as SearchResult[]);

  const [prefs, recentGroups] = await Promise.all([
    getUserPreferences(),
    Promise.all([
      idsOf("contract").length
        ? prisma.contract
            .findMany({ where: { id: { in: idsOf("contract") }, deletedAt: null }, select: { id: true, title: true } })
            .then((rows) => found("contract", rows))
        : none,
      items && idsOf("warranty").length
        ? recentItems("warranty")
        : idsOf("warranty").length
        ? prisma.product
            .findMany({ where: { id: { in: idsOf("warranty") }, deletedAt: null }, select: { id: true, description: true } })
            .then((rows) => found("warranty", rows.map((r) => ({ id: r.id, title: r.description }))))
        : none,
      enabled.has("VEHICLES") && idsOf("vehicle").length
        ? prisma.vehicle
            .findMany({ where: { id: { in: idsOf("vehicle") }, deletedAt: null }, select: { id: true, label: true } })
            .then((rows) => found("vehicle", rows.map((r) => ({ id: r.id, title: r.label }))))
        : none,
      enabled.has("HOME") && idsOf("property").length
        ? prisma.property
            .findMany({ where: { id: { in: idsOf("property") }, deletedAt: null }, select: { id: true, label: true } })
            .then((rows) => found("property", rows.map((r) => ({ id: r.id, title: r.label }))))
        : none,
      enabled.has("TRAVEL") && idsOf("trip").length
        ? prisma.trip
            .findMany({ where: { id: { in: idsOf("trip") }, deletedAt: null }, select: { id: true, title: true } })
            .then((rows) => found("trip", rows))
        : none,
      items && idsOf("inventory").length
        ? recentItems("inventory")
        : enabled.has("INVENTORY") && idsOf("inventory").length
        ? prisma.inventoryItem
            .findMany({ where: { id: { in: idsOf("inventory") }, deletedAt: null }, select: { id: true, label: true } })
            .then((rows) => found("inventory", rows.map((r) => ({ id: r.id, title: r.label }))))
        : none,
    ]),
  ]);

  // The top of the dashboard's Needs attention queue (src/lib/needsAttention.ts):
  // Due rows, then record housekeeping (a passed auto-renew end date, unconfirmed
  // scanned details). Household-wide nudges (inbox, reminder setup) stay on the dashboard.
  const [{ context: due, records }, contractsToReview, productsToReview] = await Promise.all([
    loadDueRecords(),
    prisma.contract.findMany({ where: contractRules.review.where, orderBy: { endDate: "asc" } }),
    warrantyRowsToReview(),
  ]);
  const attention = groupAttentionItems([
    ...buildDueEntryItems(attentionRows(records), due, prefs.region),
    ...buildExtractionReviewItems(contractsToReview, productsToReview),
  ]);

  return NextResponse.json(
    {
      recent: orderRecent(recent, recentGroups.flat()),
      attention: attentionSuggestions(attention, prefs),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

function hrefFor(kind: RecentKind, id: string): string {
  switch (kind) {
    case "contract":
      return `/contracts/${id}`;
    case "warranty":
      return `/products/${id}`;
    case "vehicle":
      return `/vehicles/${id}`;
    case "property":
      return `/home/${id}`;
    case "trip":
      return `/travel/${id}`;
    case "inventory":
      return `/inventory/${id}`;
  }
}
