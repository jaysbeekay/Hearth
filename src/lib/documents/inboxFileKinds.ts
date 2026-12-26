import type { SearchTextKind } from "@/lib/documents/documentText";

// #581 — what the Inbox's picker calls each kind of existing record a
// Document can be filed onto, and that record's parent. Apart from
// inboxFileTargets.ts so the client can import it without the database.
export const INBOX_FILE_TARGET_LABELS: Record<SearchTextKind, { record: string; parent: string }> = {
  VEHICLE_ITEM: { record: "Service record", parent: "Vehicle" },
  HOME_ITEM: { record: "Maintenance record", parent: "Property" },
  RENTAL_STATEMENT: { record: "Rental statement", parent: "Property" },
  TRIP_SEGMENT: { record: "Trip segment", parent: "Trip" },
  TRADE: { record: "Trade", parent: "Holding" },
};

export function isInboxFileKind(value: string): value is SearchTextKind {
  return Object.hasOwn(INBOX_FILE_TARGET_LABELS, value);
}
