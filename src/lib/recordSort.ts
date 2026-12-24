// #952 — how the desktop record tables (Contracts, Warranties) sort by a
// column. Pure, so the order is unit-tested apart from the table.

import { monthlyEquivalent } from "@/lib/utils";
import type { DueEntry } from "@/lib/duePolicy";

export const SORT_COLUMNS = ["name", "provider", "ends", "cost"] as const;
export type SortColumn = (typeof SORT_COLUMNS)[number];
export type SortDirection = "ascending" | "descending";

export interface SortState {
  column: SortColumn;
  direction: SortDirection;
}

/** What a row sorts by in each column. A null value has nothing to sort by. */
export interface SortKeys {
  name: string;
  provider: string | null;
  ends: Date | null;
  cost: number | null;
}

const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

function compareValues(a: string | number, b: string | number): number {
  return typeof a === "string" && typeof b === "string" ? collator.compare(a, b) : Number(a) - Number(b);
}

function keyValue(keys: SortKeys, column: SortColumn): string | number | null {
  switch (column) {
    case "name":
      return keys.name;
    case "provider":
      // A blank provider sorts with the missing ones, not ahead of "A".
      return keys.provider?.trim() ? keys.provider : null;
    case "ends":
      return keys.ends ? keys.ends.getTime() : null;
    case "cost":
      return keys.cost;
  }
}

/**
 * The rows in `sort`'s order, or as given when nothing is sorted. Rows with
 * no value in the column go last in both directions, and rows that tie keep
 * the order they came in (the server's), since Array.prototype.sort is stable.
 */
export function sortRows<T extends { keys: SortKeys }>(rows: readonly T[], sort: SortState | null): T[] {
  if (!sort) return [...rows];
  const sign = sort.direction === "ascending" ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = keyValue(a.keys, sort.column);
    const right = keyValue(b.keys, sort.column);
    if (left == null || right == null) return left == null ? (right == null ? 0 : 1) : -1;
    return sign * compareValues(left, right);
  });
}

/** A header click: the same column flips its direction, another column starts ascending. */
export function nextSort(current: SortState | null, column: SortColumn): SortState {
  if (current?.column === column) {
    return { column, direction: current.direction === "ascending" ? "descending" : "ascending" };
  }
  return { column, direction: "ascending" };
}

/** What a screen reader hears after a sort: "Sorted by Ends, ascending". */
export function sortAnnouncement(sort: SortState | null, labels: Record<SortColumn, string>): string {
  return sort ? `Sorted by ${new Map(Object.entries(labels)).get(sort.column)}, ${sort.direction}` : "";
}

/**
 * A Contract's cost as it sorts: a recurring cost by what it comes to a
 * month, so "R 100 / monthly" sorts above "R 600 / annually". A one-off or
 * unscheduled cost sorts by its amount. Currencies are not converted.
 */
export function contractCostSortKey(cost: number | null, billingFrequency: string | null): number | null {
  if (cost == null) return null;
  const monthly = monthlyEquivalent(cost, billingFrequency);
  return monthly === 0 && cost !== 0 ? cost : monthly;
}

/**
 * Whether a record's headline Due badge already says its end date, so the
 * Ends cell needn't repeat it: the entry is about the end date and its label
 * names a date ("Renews 14 Jan 2027", "Lapsed 7 Jul"), not a count of days
 * ("Expired 4 days ago") or a chore ("Needs new end date").
 */
export function badgeStatesEndDate(entry: Pick<DueEntry, "field" | "labelParts">, endField: DueEntry["field"]): boolean {
  return entry.field === endField && "date" in entry.labelParts;
}
