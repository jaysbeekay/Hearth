import type { SearchTextKind } from "@/lib/documents/documentText";

// #581 — what the Inbox's picker calls each kind of existing record a
// Document can be filed onto, and that record's parent. Apart from
// inboxFileTargets.ts so the client can import it without the database.
export function inboxFileTargetLabels(kind: SearchTextKind): { record: string; parent: string } {
  switch (kind) {
    case "VEHICLE_ITEM":
      return { record: "Service record", parent: "Vehicle" };
    case "HOME_ITEM":
      return { record: "Maintenance record", parent: "Property" };
    case "RENTAL_STATEMENT":
      return { record: "Rental statement", parent: "Property" };
    case "TRIP_SEGMENT":
      return { record: "Trip segment", parent: "Trip" };
    case "TRADE":
      return { record: "Trade", parent: "Holding" };
  }
}

const INBOX_FILE_KINDS: readonly string[] = [
  "VEHICLE_ITEM",
  "HOME_ITEM",
  "RENTAL_STATEMENT",
  "TRIP_SEGMENT",
  "TRADE",
] satisfies SearchTextKind[];

export function isInboxFileKind(value: string): value is SearchTextKind {
  return INBOX_FILE_KINDS.includes(value);
}

/**
 * The parent whose records the picker offers: the only one, or the one chosen
 * by its place in the list. `parent` is the select's value, "" until one is chosen.
 */
export function chosenInboxFileGroup<Group>(groups: readonly Group[], parent: string): Group | undefined {
  if (groups.length === 1) return groups[0];
  // Number("") is 0, which would offer the first parent's records.
  return parent === "" ? undefined : groups[Number(parent)];
}
