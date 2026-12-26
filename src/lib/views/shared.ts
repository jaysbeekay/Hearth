// #675 — what the detail views share. A detail view (vehicleView and the
// ones that follow it) loads one record and decides everything its page
// shows; these are the pieces every view decides the same way.
//
// Server-only: it reads the database.

import type { DueContext, DueField, VehicleDueField } from "@/lib/duePolicy";
import type { LoadedDueRecord } from "@/lib/loadDueRecords";
import { getReminderHealths, type ReminderHealth } from "@/lib/notifications/health";
import { activeSnoozeUntil } from "@/lib/snooze";

/** A record's or entry row's Documents that aren't in Trash, newest first, without their extracted text. */
export const LIVE_DOCUMENTS = {
  where: { deletedAt: null },
  orderBy: { uploadedAt: "desc" },
  omit: { extractedText: true },
} as const;

/** Entry rows (Service records, Maintenance records) newest first; undated ones last, in the order given. */
export function newestFirst<T extends { date: Date | null }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => {
    if (!a.date && !b.date) return 0;
    if (!a.date) return 1;
    if (!b.date) return -1;
    return b.date.getTime() - a.date.getTime();
  });
}

export interface SnoozeState {
  /** The day the Snooze ends, while one is running. */
  until: string | null;
  /** Who Snoozed it. */
  byName: string | null;
}

/**
 * A record's Snooze, for its banner. Null when there is nothing to Snooze
 * and no Snooze to end: the record has no Due entry (an Archived Vehicle, a
 * Cancelled Contract) and isn't Snoozed. A Snooze that is still running is
 * always returned, so the banner can end it even when a Contract has since
 * taken over every date.
 */
export function snoozeState(
  loaded: LoadedDueRecord,
  context: DueContext,
  snoozedBy: { name: string } | null,
): SnoozeState | null {
  const until = activeSnoozeUntil(loaded.record, context.today);
  if (!until && loaded.entries.length === 0) return null;
  return { until, byName: snoozedBy?.name ?? null };
}

export interface ReminderCard<F extends DueField = DueField> {
  /** The date the card is about. */
  field: F;
  health: ReminderHealth;
}

const VEHICLE_CARD_ORDER: readonly VehicleDueField[] = ["regoExpiry", "insuranceExpiry", "nextServiceDue"];

/**
 * The one Reminder-card rule (#675): a card for each of the record's Due
 * entries, and none without one. So an Archived Vehicle, a date a Contract
 * Covers and a Covered lease have no card, because the Due policy gives them
 * no entry. A record held by Needs review or Snoozed keeps its entry, so it
 * keeps its card, and the card's health says why nothing is going out.
 *
 * A Vehicle has a card per date, in a fixed order. Every other record has
 * one card for the whole record, named after its own most pressing date. A
 * Cost review (ADR 0005) is not a date of the record's, so a Contract whose
 * only Due entry is one has no card. The card's health still reports
 * whichever entry reminds, which for a Contract with both is the Cost review.
 */
export function reminderCards(
  loaded: Extract<LoadedDueRecord, { kind: "vehicle" }>,
  context: DueContext,
  userId: string | undefined,
): Promise<ReminderCard<VehicleDueField>[]>;
export function reminderCards(
  loaded: LoadedDueRecord,
  context: DueContext,
  userId: string | undefined,
): Promise<ReminderCard[]>;
export async function reminderCards(
  loaded: LoadedDueRecord,
  context: DueContext,
  userId: string | undefined,
): Promise<ReminderCard[]> {
  const present = new Set(loaded.entries.map((entry) => entry.field));
  const vehicleFields = loaded.kind === "vehicle" ? VEHICLE_CARD_ORDER.filter((field) => present.has(field)) : null;
  const fields =
    vehicleFields ??
    loaded.entries
      .filter((entry) => entry.field !== "costReview")
      .slice(0, 1)
      .map((entry) => entry.field);
  if (fields.length === 0) return [];
  const healths = await getReminderHealths({
    ownerType: loaded.ownerType,
    ownerId: loaded.id,
    record: loaded.record,
    fields: vehicleFields ?? [undefined],
    userId,
    context,
  });
  return fields.map((field, i) => ({ field, health: healths[i] }));
}
