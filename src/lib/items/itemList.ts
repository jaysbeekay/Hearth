import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { DueSelection } from "@/lib/listDue";
import {
  bothMatch,
  filtersForChip,
  ITEM_MISSING_SELECT,
  itemFilterWheres,
  itemMissingParts,
  itemRules,
  type ListFilterCounts,
  type ListFilters,
  type ToggleableFilter,
} from "@/lib/recordFilters";
import { DOCUMENT_COUNT } from "@/lib/items/warrantyRows";

// #380 — the Items list: every Item not in Trash, with or without a
// Warranty, under the search and chips the Warranties list has. Each row is
// the Item under a Warranty's field names (as warrantyRows.ts gives the
// other readers), so the list component and the Due policy read it as they
// read a Warranty.

/** The chips the Items list shows: the Warranties list's. */
export const ITEM_CHIPS: ToggleableFilter[] = ["dueSoon", "lapsed", "review", "noDocument", "missingDetails", "important"];

const INCLUDE = { warranty: true, _count: DOCUMENT_COUNT } as const satisfies Prisma.ItemInclude;

/** The list's search box: the text a row is found by. */
function textMatch(q: string): Prisma.ItemWhereInput {
  return {
    OR: [
      { description: { contains: q } },
      { manufacturer: { contains: q } },
      { model: { contains: q } },
      { vendor: { contains: q } },
      { serialNumber: { contains: q } },
      { barcode: { contains: q } },
    ],
  };
}

// `?due=soon` and `?due=lapsed` are the Due record loader's Warranties,
// checked in memory. Its ids are Item ids once Items are switched on and the
// Warranties' own before that (the preview), so a row matches by either.
// Missing key details narrows in the query and `matches` decides (ADR 0007).
// An Archived Item is on the list's own Archived section (archivedItemRows, #355).
function itemListQuery(q: string | undefined, filters: ListFilters, due: DueSelection) {
  const and: Prisma.ItemWhereInput[] = [];
  if (q) and.push(textMatch(q));
  and.push(...itemFilterWheres(filters));
  const selected = filters.due && due.matches("warranty", filters.due);
  const matches = bothMatch(
    selected && ((row: { id: string; legacyProductId: string | null }) => selected(row) || (row.legacyProductId !== null && selected({ id: row.legacyProductId }))),
    filters.missingDetails && itemRules.missingDetails.matches,
  );
  return { where: { deletedAt: null, archivedAt: null, AND: and } satisfies Prisma.ItemWhereInput, matches };
}

/** Each chip's count: the length of the list it opens from here, search and other chips kept. */
export async function itemListCounts(q: string | undefined, filters: ListFilters, due: DueSelection): Promise<ListFilterCounts> {
  const entries = await Promise.all(
    ITEM_CHIPS.map(async (chip) => {
      const { where, matches } = itemListQuery(q, filtersForChip(filters, chip), due);
      const count = matches
        ? (await prisma.item.findMany({ where, select: { id: true, legacyProductId: true, ...ITEM_MISSING_SELECT } })).filter(matches).length
        : await prisma.item.count({ where });
      return [chip, count] as const;
    }),
  );
  return Object.fromEntries(entries);
}

/** The list's rows: by Warranty end date, soonest first, then by name those with no end date or no Warranty. */
export async function itemListRows(q: string | undefined, filters: ListFilters, due: DueSelection) {
  const { where, matches } = itemListQuery(q, filters, due);
  const items = await prisma.item.findMany({
    where,
    include: INCLUDE,
    orderBy: [{ warranty: { endDate: { sort: "asc", nulls: "last" } } }, { description: "asc" }],
  });
  return (matches ? items.filter(matches) : items).map(listRow);
}

function listRow({ warranty, ...item }: Prisma.ItemGetPayload<{ include: typeof INCLUDE }>) {
  return {
    ...item,
    warrantyEndDate: warranty?.endDate ?? null,
    reminderDaysBefore: warranty?.reminderDaysBefore ?? null,
    snoozedUntil: warranty?.snoozedUntil ?? null,
    snoozedFor: warranty?.snoozedFor ?? null,
    snoozedById: warranty?.snoozedById ?? null,
    item: { href: `/items/${item.id}`, hasWarranty: warranty !== null, missing: itemMissingParts({ ...item, warranty }) as string[] },
  };
}

/** #355 — the Archived Items, latest archived first, for the list's own section below the rest. A search narrows them as it does the list. */
export async function archivedItemRows(q?: string) {
  const items = await prisma.item.findMany({ where: { deletedAt: null, archivedAt: { not: null }, ...(q ? textMatch(q) : {}) }, include: INCLUDE, orderBy: { archivedAt: "desc" } });
  return items.map(listRow);
}
