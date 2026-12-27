import { prisma } from "@/lib/prisma";
import { LIVE_ITEM_DOCUMENT } from "@/lib/documents/itemDocumentRows";
import { sortByHitRank } from "@/lib/documents/documentSearch";
import { collapseVersionHits } from "@/lib/documents/searchVersions";
import { ITEM_MISSING_SELECT, itemFilterWheres, itemMissingParts, itemRules, type ListFilters } from "@/lib/recordFilters";
import { SEARCH_GROUP_LIMIT as LIMIT, matchedViaFields, missingSubtitle, olderLabel, ownerSubtitle, withArchived } from "@/lib/searchResultText";

// #380: what Search finds once Items are switched on, in place of the
// Warranties and Inventory items left in the old tables. One group, "Items",
// with every filter the Warranties took; the Inventory module doesn't gate
// it, as Items are always on (ADR 0001). So an Item that was an Inventory
// item now takes part in every filter, where it only had Missing key details.

/** The heading Search files an Item under. */
export const ITEM_SEARCH_GROUP = "Items";

interface ItemResult {
  id: string;
  title: string;
  subtitle?: string;
  href: string;
  group: string;
  matchedInDocument?: boolean;
}

export interface ItemSearchInput {
  /** The search text, or "" when only filters were given. */
  q: string;
  /** Whether `q` is long enough to search on. */
  textOk: boolean;
  /** `q` is one of the words that mean every Warranty ("warranties"). */
  warrantyAlias: boolean;
  filters: ListFilters;
  /** The Due filter's check on an Item's id, when `?due=` is set. */
  dueMatches: ((row: { id: string }) => boolean) | null | undefined | false;
  /** Items whose Document text matched, from searchItemDocumentsFts. */
  documentHits: { itemId: string }[];
}

/** Items matching the text and filters. An Archived Item is found by text and says so; no filter selects one. */
export async function itemSearchResults(input: ItemSearchInput): Promise<ItemResult[]> {
  const { q, textOk, warrantyAlias, filters, dueMatches, documentHits } = input;
  const contains = { contains: q };
  const missing = filters.missingDetails ? itemRules.missingDetails.matches : null;
  // Under "warranties" the Items that have one come first, so the limit
  // applies after that ordering.
  const inMemory = dueMatches || missing || warrantyAlias;
  const rows = await prisma.item.findMany({
    where: {
      deletedAt: null,
      AND: [
        ...(textOk
          ? [
              {
                OR: [
                  // "warranties" finds every Item that has one, as well as
                  // any Item that says the word.
                  ...(warrantyAlias ? [{ warranty: { isNot: null } }] : []),
                  { description: contains },
                  { manufacturer: contains },
                  { model: contains },
                  { vendor: contains },
                  { serialNumber: contains },
                  { barcode: contains },
                  { id: { in: [...new Set(documentHits.map((hit) => hit.itemId))] } },
                ],
              },
            ]
          : []),
        ...itemFilterWheres(filters),
      ],
    },
    select: { id: true, description: true, manufacturer: true, model: true, vendor: true, ...ITEM_MISSING_SELECT },
    orderBy: { createdAt: "desc" },
    // With an in-memory check the limit applies after it.
    ...(inMemory ? {} : { take: LIMIT }),
  });
  const passing = inMemory ? rows.filter((row) => (!dueMatches || dueMatches(row)) && (!missing || missing(row))) : rows;
  const ordered = warrantyAlias ? [...passing.filter((row) => row.warranty), ...passing.filter((row) => !row.warranty)] : passing;
  return ordered.slice(0, LIMIT).map((r) => {
    const ownFields = [r.description, r.manufacturer, r.model, r.vendor];
    // An Item listed for having a Warranty wasn't found by the word itself.
    const text = textOk && !(warrantyAlias && r.warranty);
    const viaNumber = text && matchedViaFields(q, [r.serialNumber, r.barcode]) && !matchedViaFields(q, ownFields);
    const subtitle = filters.missingDetails
      ? missingSubtitle(itemMissingParts(r))
      : viaNumber
        ? [r.manufacturer, `# ${r.serialNumber ?? r.barcode}`].filter(Boolean).join(" · ")
        : (r.manufacturer ?? undefined);
    return {
      id: r.id,
      title: r.description,
      subtitle: withArchived(subtitle, r.archivedAt),
      href: `/items/${r.id}`,
      group: ITEM_SEARCH_GROUP,
      matchedInDocument: text ? !matchedViaFields(q, [...ownFields, r.serialNumber, r.barcode]) : false,
    };
  });
}

/** Document results for Items: one per Document, the latest version, as for every other kind. */
export async function itemDocumentSearchResults(q: string, hits: { docId: string }[]): Promise<ItemResult[]> {
  if (hits.length === 0) return [];
  const rows = await prisma.itemDocument.findMany({
    where: { id: { in: hits.map((hit) => hit.docId) }, ...LIVE_ITEM_DOCUMENT },
    select: { id: true, filename: true, item: { select: { id: true, description: true } } },
  });
  return (await collapseVersionHits("ITEM", sortByHitRank(rows, hits))).slice(0, LIMIT).map((r) => ({
    id: r.id,
    title: r.filename,
    subtitle: ownerSubtitle(olderLabel(r), r.item.description),
    href: `/items/${r.item.id}`,
    group: "Documents",
    matchedInDocument: !matchedViaFields(q, [r.filename]),
  }));
}
