// The Reminder schedule (ADR 0003, #387): the one place that decides, for a
// Due entry, which Reminder goes out on this check and when the next one
// will. The scheduler (scheduler.ts) asks it what to send; the Reminder
// health card and the household roll-up (health.ts) ask it what to show, so
// the two can't disagree (#381).
//
// Pure: no database, no clock. Entries come from the Due policy
// (duePolicy.ts), so day counts are already in the household's day, and
// `today` is the household's calendar day.
//
// The sent log is keyed by date: a row counts as sent for an entry only when
// it is a SENT row for the same field, channel, threshold AND Due entry
// date. Moving a date therefore resets its Reminders without any writer
// clearing anything (#382). Rows with no date are stale history.

import {
  addDays,
  daysBetween,
  dueEntries,
  formatDueDate,
  noticeApplies,
  type CalendarDay,
  type DueContext,
  type DueEntry,
  type DueRecord,
} from "@/lib/duePolicy";
import { parseThresholds } from "@/lib/notifications/thresholds";
import { activeSnoozeUntil, type SnoozeFields } from "@/lib/snooze";

export const REMINDER_CHANNELS = ["EMAIL", "NTFY", "WEBHOOK", "PUSH"] as const;
export type ReminderChannel = (typeof REMINDER_CHANNELS)[number];

/** One row of the sent log, as the schedule needs it. */
export interface SentLogRow {
  field: string;
  channel: ReminderChannel;
  thresholdDays: number;
  /** The Due entry date this row was sent for; null for stale history. */
  dueDate: CalendarDay | null;
  status: "SENT" | "FAILED";
}

export interface ChannelSchedule {
  /** The threshold to send a Reminder for on this check, or null for nothing to send. */
  sendNow: number | null;
  /**
   * The day the next Reminder goes out: `today` while `sendNow` is set (it
   * goes on the next check), else the next threshold's day. Null when no
   * Reminder is left for this entry. Never before `today`.
   */
  nextReminderOn: CalendarDay | null;
}

export type ReminderSchedule = Record<ReminderChannel, ChannelSchedule>;

/** Records that can have Reminders: every Due record, a Tenancy's lease end included (#388). */
export type ReminderRecord = DueRecord;

const NOTHING: ChannelSchedule = { sendNow: null, nextReminderOn: null };

function nothing(): ReminderSchedule {
  return { EMAIL: NOTHING, NTFY: NOTHING, WEBHOOK: NOTHING, PUSH: NOTHING };
}

/**
 * A record's Reminder thresholds in days, ascending: its own whole-day list,
 * else the household default's — the same list the Due policy's due-soon
 * window is the largest of.
 */
export function reminderThresholds(reminderDaysBefore: string | null | undefined, defaultDays: string): number[] {
  const whole = (value: string | null | undefined) =>
    value?.trim() ? parseThresholds(value).filter(Number.isInteger) : [];
  const own = whole(reminderDaysBefore);
  return own.length > 0 ? own : whole(defaultDays);
}

/** Whether an entry's state can still carry Reminders: today or ahead, and not Ended, Lapsed or waiting on a new end date. */
function remindableState(entry: DueEntry): boolean {
  return entry.daysLeft >= 0 && (entry.state === "due-soon" || entry.state === "later");
}

/**
 * The Due entries of a record that get Reminders. A Contract gets them for
 * its notice deadline, and for its end date only when it doesn't
 * auto-renew; an auto-renewing Contract simply carries on, so its end date
 * never reminds. Cancelled Contracts have no entries at all. Nothing gets a
 * Reminder once its date has passed.
 */
export function reminderEntries(record: ReminderRecord, ctx: DueContext): DueEntry[] {
  return dueEntries(record, ctx).filter(
    (entry) =>
      remindableState(entry) &&
      !(record.kind === "contract" && record.renewalType === "AUTO_RENEW" && entry.field === "endDate"),
  );
}

/** Why a dated record has nothing left to be reminded of (#806). */
export type NoReminderReason =
  | { kind: "no-notice-period" }
  | { kind: "notice-deadline-passed"; renewsOn: CalendarDay }
  | { kind: "date-passed" };

/**
 * Why none of a record's dates gets Reminders, or null when one does or it
 * has no date. `field` narrows a Vehicle to one of its dates.
 */
export function noReminderReason(record: ReminderRecord, ctx: DueContext, field?: string): NoReminderReason | null {
  const ofField = (entry: DueEntry) => !field || entry.field === field;
  const entries = dueEntries(record, ctx).filter(ofField);
  // The reason is about the record's own date. A Cost review (#243) that is
  // Overdue only speaks for a Contract with no other date.
  const entry = entries.find((e) => e.field !== "costReview") ?? entries[0];
  if (!entry || reminderEntries(record, ctx).some(ofField)) return null;
  if (entry.daysLeft < 0) return { kind: "date-passed" };
  if (record.kind !== "contract") return null;
  // Only an auto-renewing Contract is quiet about a date still ahead.
  return noticeApplies(record) ? { kind: "notice-deadline-passed", renewsOn: entry.date } : { kind: "no-notice-period" };
}

/**
 * Per channel: what to send for `entry` on this check, and when the next
 * Reminder goes out.
 *
 * - Only the most urgent threshold crossed so far matters. If it hasn't been
 *   sent for this date, it goes now. So when several thresholds are crossed
 *   at once (a record added late, or the scheduler was down) one catch-up
 *   Reminder goes out, and the larger thresholds it passed over never send.
 * - Otherwise the next Reminder is due on the day the next threshold is
 *   crossed.
 * - A FAILED row doesn't count as sent, so it's retried on the next check.
 */
export function reminderSchedule(
  entry: DueEntry,
  thresholds: number[],
  sentLog: SentLogRow[],
  today: CalendarDay,
): ReminderSchedule {
  if (!remindableState(entry) || thresholds.length === 0) return nothing();

  const crossed = thresholds.filter((t) => entry.daysLeft <= t);
  const current = crossed.length > 0 ? Math.min(...crossed) : null;

  const forChannel = (channel: ReminderChannel): ChannelSchedule => {
    const sent = new Set(
      sentLog
        .filter(
          (row) =>
            row.status === "SENT" &&
            row.channel === channel &&
            row.field === entry.field &&
            row.dueDate === entry.date,
        )
        .map((row) => row.thresholdDays),
    );
    if (current != null && !sent.has(current)) return { sendNow: current, nextReminderOn: today };
    const ahead = thresholds.filter((t) => t < entry.daysLeft && !sent.has(t));
    const next = ahead.length > 0 ? addDays(entry.date, -Math.max(...ahead)) : null;
    return { sendNow: null, nextReminderOn: next != null && next > today ? next : null };
  };
  return {
    EMAIL: forChannel("EMAIL"),
    NTFY: forChannel("NTFY"),
    WEBHOOK: forChannel("WEBHOOK"),
    PUSH: forChannel("PUSH"),
  };
}

export interface ReminderPlanEntry {
  entry: DueEntry;
  schedule: ReminderSchedule;
}

export interface ReminderPlan {
  /** A record that Needs review holds its Reminders until it's confirmed. */
  held: boolean;
  thresholds: number[];
  /**
   * #354 — the day a Snoozed record comes back, while it's Snoozed: its
   * Reminders wait until then. Null when it isn't Snoozed.
   */
  snoozedUntil: CalendarDay | null;
  /** Entries that get Reminders; empty while held or Snoozed. */
  entries: ReminderPlanEntry[];
}

/** A record as the Reminder plan reads it: its Due record, plus the review hold and any Snooze. */
export type PlannedRecord = ReminderRecord & { extractionPending?: boolean } & SnoozeFields;

/** The whole Reminder picture for one record: the scheduler and the health card both start here. */
export function reminderPlan(record: PlannedRecord, ctx: DueContext, sentLog: SentLogRow[]): ReminderPlan {
  const thresholds = reminderThresholds(record.reminderDaysBefore, ctx.defaultReminderDays);
  const held = record.extractionPending === true;
  const snoozedUntil = activeSnoozeUntil(record, ctx.today);
  if (held || snoozedUntil) return { held, snoozedUntil, thresholds, entries: [] };
  return {
    held,
    snoozedUntil,
    thresholds,
    entries: reminderEntries(record, ctx).map((entry) => ({
      entry,
      schedule: reminderSchedule(entry, thresholds, sentLog, ctx.today),
    })),
  };
}

export interface DeviceReminderDay {
  entry: DueEntry;
  thresholdDays: number;
  day: CalendarDay;
}

/**
 * The days from `today` to `today + horizonDays` on which a record's
 * Reminders fall, one per threshold. Unlike the server's channels there's no
 * catch-up: a threshold already passed when the member turned this on gives
 * nothing, and the next one is what reminds. Empty while the record is held
 * for review or Snoozed (the plan has no entries then); the next sync after
 * that ends picks it up.
 */
export function upcomingReminderDays(plan: ReminderPlan, today: CalendarDay, horizonDays: number): DeviceReminderDay[] {
  const until = addDays(today, horizonDays);
  return plan.entries.flatMap(({ entry }) =>
    plan.thresholds
      .map((thresholdDays) => ({ entry, thresholdDays, day: addDays(entry.date, -thresholdDays) }))
      .filter(({ day }) => day >= today && day <= until),
  );
}

export type NextReminderPreview =
  | {
      /** The entry the next Reminder is about, with `daysLeft` as the Reminder will say it. */
      entry: DueEntry;
      daysRemaining: number;
      when: { kind: "next-check" } | { kind: "on"; day: CalendarDay };
    }
  | {
      /** The record's date, shown for reference; no Reminder will go out for it. */
      entry: DueEntry;
      daysRemaining: number;
      when: { kind: "none"; reason: string };
    };

/**
 * What "Send test reminder" previews (#387): the next Reminder the schedule
 * would really send for `record` on any of `channels` — its Due entry, the
 * day count it will carry, and when it goes. When none will ever go out,
 * the record's date and a plain reason why. Null when the record has no
 * date at all. `field` narrows a Vehicle to one of its dates.
 */
export function nextReminderPreview(
  record: PlannedRecord,
  ctx: DueContext,
  sentLog: SentLogRow[],
  options: { field?: string; channels: readonly ReminderChannel[] },
): NextReminderPreview | null {
  const ofField = (entries: DueEntry[]) => (options.field ? entries.filter((e) => e.field === options.field) : entries);
  const plan = reminderPlan(record, ctx, sentLog);

  let best: { entry: DueEntry; day: CalendarDay; now: boolean } | null = null;
  for (const { entry, schedule } of plan.entries) {
    if (options.field && entry.field !== options.field) continue;
    for (const channel of options.channels) {
      const s = schedule[channel];
      if (s.nextReminderOn == null) continue;
      if (!best || s.nextReminderOn < best.day) best = { entry, day: s.nextReminderOn, now: s.sendNow != null };
    }
  }
  if (best) {
    return best.now
      ? { entry: best.entry, daysRemaining: best.entry.daysLeft, when: { kind: "next-check" } }
      : {
          entry: best.entry,
          // On the day it goes, the Reminder counts from that day.
          daysRemaining: best.entry.daysLeft - daysBetween(ctx.today, best.day),
          when: { kind: "on", day: best.day },
        };
  }

  // Nothing will go out. Show the date the record is about, and say why.
  const all = ofField(dueEntries(record, ctx));
  const remindable = ofField(plan.entries.map((p) => p.entry));
  const entry = remindable[0] ?? all.find((e) => e.field !== "noticeDeadline") ?? all[0];
  if (!entry) return null;
  const reason = (() => {
    if (plan.held) return "it needs review, so its reminders are on hold until it's confirmed.";
    if (plan.snoozedUntil) return `it's snoozed, so its reminders wait until ${formatDueDate(plan.snoozedUntil, ctx.today)}.`;
    if (plan.thresholds.length === 0) return "it has no reminder thresholds set.";
    if (record.kind === "contract" && record.status !== "ACTIVE") return "it isn't active.";
    if (remindable.length > 0) return "every reminder for its date has already been sent.";
    if (entry.daysLeft < 0) return "its date has passed.";
    if (record.kind === "contract" && record.renewalType === "AUTO_RENEW") {
      return "it renews automatically, so its end date never gets a reminder.";
    }
    return "no reminder is left for its date.";
  })();
  return { entry, daysRemaining: entry.daysLeft, when: { kind: "none", reason } };
}

/** Whether a log row is about one of the record's current Reminder entries, rather than history for an earlier date. */
export function isCurrentLogRow(row: Pick<SentLogRow, "field" | "dueDate">, entries: DueEntry[]): boolean {
  return row.dueDate != null && entries.some((e) => e.field === row.field && e.date === row.dueDate);
}

/** A household's records by log owner type and id. */
// ITEM: a Warranty's owner once Items are switched on (#380); none before then.
export type ReminderRecordsByOwner = Record<"CONTRACT" | "PRODUCT" | "VEHICLE" | "TENANCY", Map<string, ReminderRecord>> &
  Partial<Record<"ITEM", Map<string, ReminderRecord>>>;

/** The parts of a log row that decide whether a failure is still live. */
export interface FailureLogRow {
  ownerType: string;
  ownerId: string;
  field: string;
  channel: string;
  dueDate: Date | null;
  status: string;
  sentAt: Date;
}

/**
 * The FAILED rows in `logs` that no later send has replaced. A FAILED row
 * stops counting once a later SENT row exists for the same owner, field,
 * channel and date. Under catch-up a passed-over threshold is never retried,
 * so its FAILED row is never overwritten; a later threshold's successful
 * send is what clears it. The health card and the dashboard both use this,
 * so they can't disagree about whether a Reminder failed.
 */
export function liveFailures<L extends FailureLogRow>(logs: L[]): L[] {
  const sameKey = (a: FailureLogRow, b: FailureLogRow) =>
    a.ownerType === b.ownerType &&
    a.ownerId === b.ownerId &&
    a.field === b.field &&
    a.channel === b.channel &&
    (a.dueDate?.getTime() ?? null) === (b.dueDate?.getTime() ?? null);
  return logs.filter(
    (f) => f.status === "FAILED" && !logs.some((s) => s.status === "SENT" && sameKey(s, f) && s.sentAt > f.sentAt),
  );
}

/**
 * The failed log rows that are still a live problem: about one of a
 * record's current Reminder entries (with a date-keyed log, a failure for an
 * earlier date, since moved or passed, is history), and not replaced by a
 * later send (liveFailures). Pass every row for the owners concerned, SENT
 * ones included, so a later send can be seen.
 */
export function currentFailedLogs<L extends FailureLogRow>(
  logs: L[],
  records: ReminderRecordsByOwner,
  ctx: DueContext,
): L[] {
  return liveFailures(logs).filter((log) => {
    const record = records[log.ownerType as keyof typeof records]?.get(log.ownerId);
    if (!record) return false;
    const dueDate = log.dueDate ? dateToDay(log.dueDate) : null;
    return isCurrentLogRow({ field: log.field, dueDate }, reminderEntries(record, ctx));
  });
}

/** A calendar day as the UTC-midnight Date that date columns store. */
export function dayToDate(day: CalendarDay): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** The calendar day a UTC-midnight date column holds. */
export function dateToDay(date: Date): CalendarDay {
  return date.toISOString().slice(0, 10);
}
