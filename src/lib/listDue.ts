// #395/#384/#994 — what `?due=soon` / `?due=overdue` / `?due=lapsed` select on
// the Contracts and Warranties lists, their chip counts, and Search's same
// filters. The Due record loader decides (ADR 0002, #674): a filter keeps
// the rows whose id the loader gave a Due entry in the state asked for, so
// the lists and Search show exactly what the dashboard, Upcoming and
// Reminders do. There is no date-range query here; a Due entry with no end
// date behind it (a Cost review, ADR 0005) is selected like any other. The
// check is in memory, not an `id IN (...)`: years of Lapsed Warranties
// would pass the database's limit on query parameters.
//
// - `soon`: an entry is due soon, inside the record's own due-soon window.
// - `overdue`: on Contracts, an Expired (manual-renewal) one. Ended and
//   auto-renewing Contracts are never overdue. On Vehicles, any date that
//   has passed. A Warranty is never overdue, so it selects none.
// - `lapsed`: Warranties past their end date, for the list's "Lapsed" chip.
//   Lapsed is not a Due state (GLOSSARY.md), so it isn't spelled `overdue`;
//   only Warranties lapse, so it selects nothing else.
import type { CalendarDay, DueContext, DueState } from "@/lib/duePolicy";
import { loadDueRecords } from "@/lib/loadDueRecords";
import type { DueFilter } from "@/lib/recordFilters";

/** UTC midnight of a calendar day: how stored dates compare with it. */
export function dayStart(day: CalendarDay): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** The kinds of record a `?due=` filter can select. */
export type ListDueKind = "contract" | "warranty" | "vehicle";

/**
 * The state a `?due=` value selects on each kind of record, or null when it
 * can select nothing there: only Warranties are ever Lapsed, and a Warranty
 * is never overdue (it lapses instead).
 */
function selectedState(kind: ListDueKind, due: DueFilter): DueState | null {
  switch (due) {
    case "soon":
      return "due-soon";
    case "overdue":
      return kind === "warranty" ? null : "overdue";
    case "lapsed":
      return kind === "warranty" ? "lapsed" : null;
  }
}

export interface DueSelection {
  /** The ids of the records of `kind` that `?due=` selects. */
  ids(kind: ListDueKind, due: DueFilter): string[];
  /** Whether a row of `kind` is one of them, for filtering a query's rows in memory. */
  matches(kind: ListDueKind, due: DueFilter): (row: { id: string }) => boolean;
}

/**
 * What each `?due=` value selects among `kinds`, from one read of the Due
 * record loader. A page loads it once and asks it for the list and for every
 * chip count. Nothing in Trash, Cancelled or Archived is ever selected, and
 * no Vehicle while the Vehicles module is off: the loader leaves those out.
 */
export async function loadDueSelection(kinds: readonly ListDueKind[], context: DueContext): Promise<DueSelection> {
  const { records } = await loadDueRecords({ kinds, context });
  const ids = (kind: ListDueKind, due: DueFilter) => {
    const state = selectedState(kind, due);
    if (!state) return [];
    return records
      .filter((record) => record.kind === kind && record.entries.some((entry) => entry.state === state))
      .map((record) => record.id);
  };
  return {
    ids,
    matches: (kind, due) => {
      const selected = new Set(ids(kind, due));
      return (row) => selected.has(row.id);
    },
  };
}
