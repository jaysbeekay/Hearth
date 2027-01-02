// The Due policy (ADR 0002): the one place that decides, for any record,
// which dated obligations it has, how many days each has left, what state
// each is in and what its badge says. Lists, the dashboard, Needs
// attention, Search, Upcoming, iCal, banners, MCP, the Assistant and the
// Reminder schedule all ask this module instead of working it out
// themselves. A database query may narrow candidates roughly, but never
// decides Due on its own.
//
// Kept pure and dependency-light so it can run anywhere (server, client,
// vitest): `today` is always passed in as the household's calendar day, and
// this module never reads the clock. The standalone mobile shell runs
// this same code, generated into ios-shell/www/rules.js (ADR 0010): after a
// change here, run `npm run build:shell-rules`. Both test suites run
// tests/fixtures/due-policy-cases.json, so a rule change also changes that.
//
// Labels (#422): each entry carries `labelParts`, the label as a key and its
// parameters, and `label`, those parts in the plain default format the
// shared cases pin. Screens render `labelParts` in the viewer's date format
// (dueLabel.ts); this module never reads Preferences.
//
// Input contract:
// - Date fields (end dates, rego expiry and so on) are calendar dates
//   stored at UTC midnight, so a date's calendar day is its UTC date. A
//   `Date`, a `YYYY-MM-DD` string, or a full ISO-8601 timestamp with `Z` or
//   an offset is accepted; a timestamp is reduced to its UTC date, so
//   "2026-10-25T00:00:00+11:00" is the 24th. Anything else (locale strings
//   like "10/24/2026", impossible dates like "2026-13-45") counts as no date.
// - `status` and `renewalType` are the Prisma enum values, matched exactly.
//   Only "CANCELLED" is cancelled; any other status is active. Only
//   "AUTO_RENEW" and "FIXED_TERM" are special; any other renewal type,
//   including lowercase spellings, is treated as MANUAL_RENEWAL.
// - Reminder thresholds and notice periods must be whole days; anything
//   else is unusable and ignored.
// - A Contract's `lastCostReviewAt` is a stored calendar date like the
//   others. Its `createdAt` is a moment: a Cost review reads it as the day it
//   falls on in the household's zone.

import { isValidTimeZone, isoDay, resolveTimeZone, shortMonthName, zonedDayParts } from "@/lib/dateParts";
import { parseThresholds } from "@/lib/notifications/thresholds";

export { isValidTimeZone, resolveTimeZone, shortMonthName };

/** A calendar day as `YYYY-MM-DD`. */
export type CalendarDay = string;

export type DateInput = Date | string | null | undefined;

export type DueState = "later" | "due-soon" | "overdue" | "ended" | "lapsed" | "needs-new-end-date";

export type VehicleDueField = "regoExpiry" | "insuranceExpiry" | "nextServiceDue";

export type DueField = "noticeDeadline" | "endDate" | "costReview" | "warrantyEndDate" | VehicleDueField | "leaseEnd";

export interface DueEntry {
  field: DueField;
  date: CalendarDay;
  /** Days from today to `date` in the household's day; negative once passed. */
  daysLeft: number;
  state: DueState;
  /**
   * The badge text in the plain default format ("Cancel by 3 Nov"), as the
   * shared cases pin it (and the standalone shell renders).
   *
   * @deprecated for display: screens must render `<DueLabelText entry={…} />`
   * (or `formatDueLabel`), which reads the viewer's date format; this text
   * ignores it (#422, src/lib/dueLabel.ts). Kept for the shared cases.
   */
  label: string;
  /** What the label says, as a key and its parameters, for a renderer to format. */
  labelParts: DueLabel;
}

/**
 * A Due label as a key plus parameters (#422): the policy decides what the
 * badge says, and a renderer decides how its date and numbers read. The
 * upcoming-date keys say "today" on the day itself.
 */
export type DueLabel =
  | {
      key:
        | "cancelBy"
        | "renews"
        | "expires"
        | "ends"
        | "regoDue"
        | "insuranceDue"
        | "serviceDue"
        | "leaseEnds"
        | "costReview"
        | "ended"
        | "lapsed";
      date: CalendarDay;
      /** The household's today: for "today", and for leaving out the current year. */
      today: CalendarDay;
    }
  | { key: "expiredAgo" | "regoExpiredAgo" | "insuranceExpiredAgo" | "serviceOverdue" | "costReviewOverdue"; days: number }
  | { key: "needsNewEndDate" | "leaseEnded" };

export type DueRecord =
  | {
      kind: "contract";
      endDate: DateInput;
      noticePeriodDays: number | null;
      renewalType: string;
      status: string;
      reminderDaysBefore?: string | null;
      /**
       * What a Cost review (ADR 0005) reads. A Contract with no cost has
       * none; one never reviewed counts from its start date, else the day it
       * was added.
       */
      cost?: number | null;
      startDate?: DateInput;
      createdAt?: DateInput;
      lastCostReviewAt?: DateInput;
    }
  | { kind: "warranty"; warrantyEndDate: DateInput; reminderDaysBefore?: string | null }
  | {
      kind: "vehicle";
      regoExpiry: DateInput;
      insuranceExpiry: DateInput;
      nextServiceDue: DateInput;
      reminderDaysBefore?: string | null;
      /**
       * Dates a linked Contract Covers instead (#373). Those fields return no
       * entry here, since the Contract's own entries stand in for them.
       */
      coveredFields?: VehicleDueField[];
      /**
       * #487 review — the end date of a Covered field whose Covering Contract
       * is fixed-term. Such a Contract just ends ("Ended", never Due), so once
       * that date has passed the Vehicle is uncovered: the field gets an
       * Overdue entry from that date instead of staying silent.
       */
      fixedTermCoverEnds?: Partial<Record<VehicleDueField, DateInput>>;
      /**
       * Set once the household no longer has the Vehicle (Archived, #355):
       * it has no Due entries, so no Reminders, and drops out of Needs
       * attention, Upcoming and iCal. Any non-null value counts.
       */
      archivedAt?: DateInput;
    }
  | {
      kind: "tenancy";
      leaseEnd: DateInput;
      reminderDaysBefore?: string | null;
      /**
       * #457 — set when the Tenancy's linked Contract Covers it (its end date
       * is the lease end): the Contract's own entries stand in, so the lease
       * end returns no entry here and only one Reminder stream fires.
       */
      coveredFields?: "leaseEnd"[];
      /**
       * The lease end, when the Covering Contract is fixed-term. Such a
       * Contract just ends ("Ended", never Due), so once that date has passed
       * the Tenancy's own "set the new lease end" Housekeeping comes back.
       */
      fixedTermCoverEnds?: { leaseEnd?: DateInput };
    };

export interface DueContext {
  today: CalendarDay;
  /** The household default Reminder thresholds, as `getReminderConfig().defaultDays`. */
  defaultReminderDays: string;
  /**
   * The household's Cost review setting (ADR 0005): how many months apart,
   * and the day Cost reviews were switched on. Left out or null, they are
   * off and no Contract has one.
   */
  costReview?: {
    intervalMonths: number;
    since: DateInput;
    /** The household's zone, for the day a Contract was added. UTC when left out. */
    timeZone?: string;
  } | null;
}

const DAY_MS = 86_400_000;

// ─── Household day ────────────────────────────────────────────────────────────

/**
 * The server's own zone, used until an admin picks a household timezone:
 * `TZ` (a POSIX ":Area/City" loses its colon), else the zone Node is
 * actually running in, else UTC.
 */
export function serverTimeZone(envTz: string | null | undefined): string {
  return resolveTimeZone(envTz?.replace(/^:/, ""), Intl.DateTimeFormat().resolvedOptions().timeZone);
}

/**
 * The calendar day `now` falls on in `timeZone` — the household's "today".
 * An invalid zone counts as UTC; an invalid `now` throws, since there is no
 * sensible day to fall back to.
 */
export function householdDay(now: Date, timeZone: string): CalendarDay {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error(`householdDay needs a valid Date for "now", got ${String(now)}`);
  }
  return isoDay(zonedDayParts(now, timeZone));
}

// ─── Calendar-day arithmetic ──────────────────────────────────────────────────

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(|:\d{2}|:\d{2}\.\d+)(Z|[+-]\d{2}:\d{2})$/;

// Milliseconds at UTC midnight of a calendar date. setUTCFullYear, unlike
// Date.UTC, doesn't read years 0–99 as 1900–1999.
function utcMidnight(y: number, m: number, d: number): number {
  const date = new Date(0);
  date.setUTCFullYear(y, m - 1, d);
  return date.getTime();
}

function dayOf(ms: number): CalendarDay | null {
  const date = new Date(ms);
  const year = date.getUTCFullYear();
  if (Number.isNaN(year) || year < 0 || year > 9999) return null;
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return `${pad(year, 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function toDay(value: DateInput): CalendarDay | null {
  if (value == null || value === "") return null;
  if (value instanceof Date) return dayOf(value.getTime());
  if (DAY_PATTERN.test(value)) {
    // Reject impossible dates such as 2026-13-45, which would otherwise roll over.
    const [y, m, d] = value.split("-").map(Number);
    return dayOf(utcMidnight(y, m, d)) === value ? value : null;
  }
  if (TIMESTAMP_PATTERN.test(value)) return dayOf(new Date(value).getTime());
  return null;
}

/**
 * The calendar day of a stored date, under the input contract above (a
 * date's day is its UTC date), or null when it isn't one.
 */
export function calendarDayOf(value: DateInput): CalendarDay | null {
  return toDay(value);
}

function dayNumber(day: CalendarDay): number {
  const [y, m, d] = day.split("-").map(Number);
  return utcMidnight(y, m, d) / DAY_MS;
}

/** The calendar day `days` after `day` (before it, when negative). */
export function addDays(day: CalendarDay, days: number): CalendarDay {
  return dayOf((dayNumber(day) + days) * DAY_MS) ?? day;
}

/** `day` moved by whole months, clamped to the end of a shorter month (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(day: CalendarDay, months: number): CalendarDay {
  const [y, m, d] = day.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(Math.min(d, lastDay))}`;
}

/** Days from `from` to `to` (negative when `to` is earlier). */
export function daysBetween(from: CalendarDay, to: CalendarDay): number {
  return dayNumber(to) - dayNumber(from);
}

// ─── Labels ───────────────────────────────────────────────────────────────────

/**
 * How a label's dates read. Day counts are always plain digits ("1234 days
 * ago"), so a label never depends on the runtime's locale data and the
 * server and browser render the same text.
 */
export interface DueLabelFormat {
  /** A calendar day, given the household's today (to leave out the current year). */
  date: (day: CalendarDay, today: CalendarDay) => string;
}

/** "3 Nov", or "3 Nov 2027" when it isn't this year. */
export function formatDueDate(day: CalendarDay, today: CalendarDay): string {
  const [, m, d] = day.split("-").map(Number);
  const short = `${d} ${shortMonthName(m)}`;
  return day.slice(0, 4) === today.slice(0, 4) ? short : `${short} ${day.slice(0, 4)}`;
}

/** The plain default format, which the shared cases (and the standalone shell) pin. */
export const PLAIN_DUE_LABEL_FORMAT: DueLabelFormat = { date: formatDueDate };

type DatedLabelKey = Extract<DueLabel, { date: CalendarDay }>["key"];

function upcomingVerb(key: DatedLabelKey): string {
  switch (key) {
    case "cancelBy":
      return "Cancel by";
    case "renews":
      return "Renews";
    case "expires":
      return "Expires";
    case "ends":
      return "Ends";
    case "regoDue":
      return "Registration due";
    case "insuranceDue":
      return "Insurance due";
    case "serviceDue":
      return "Service due";
    case "leaseEnds":
      return "Lease ends";
    case "costReview":
      return "Cost review";
    case "ended":
      return "Ended";
    case "lapsed":
      return "Lapsed";
  }
}

/**
 * A Due label's text in `format`: the plain default, unless a renderer
 * passes the viewer's date format (src/lib/dueLabel.ts).
 */
export function renderDueLabel(label: DueLabel, format: DueLabelFormat = PLAIN_DUE_LABEL_FORMAT): string {
  const ago = (days: number) => (days === 1 ? "yesterday" : `${days} days ago`);
  switch (label.key) {
    case "expiredAgo":
      return `Expired ${ago(label.days)}`;
    case "regoExpiredAgo":
      return `Registration expired ${ago(label.days)}`;
    case "insuranceExpiredAgo":
      return `Insurance expired ${ago(label.days)}`;
    case "serviceOverdue":
      return `Service overdue by ${label.days} ${label.days === 1 ? "day" : "days"}`;
    case "costReviewOverdue":
      return `Cost review overdue by ${label.days} ${label.days === 1 ? "day" : "days"}`;
    case "needsNewEndDate":
      return "Needs new end date";
    case "leaseEnded":
      return "Lease ended: set the new lease end";
    default: {
      // A passed date (Ended, Lapsed) is never today, so only upcoming ones say "today".
      const on = label.date === label.today ? "today" : format.date(label.date, label.today);
      return `${upcomingVerb(label.key)} ${on}`;
    }
  }
}

function makeEntry(field: DueField, date: CalendarDay, daysLeft: number, state: DueState, labelParts: DueLabel): DueEntry {
  return { field, date, daysLeft, state, label: renderDueLabel(labelParts), labelParts };
}

// ─── Rules ────────────────────────────────────────────────────────────────────

/** A notice deadline needs a positive, whole-day notice period on a Contract that can renew. */
export function noticeApplies(input: { noticePeriodDays: number | null; renewalType: string }): boolean {
  return (
    input.renewalType !== "FIXED_TERM" &&
    input.noticePeriodDays != null &&
    Number.isInteger(input.noticePeriodDays) &&
    input.noticePeriodDays > 0
  );
}

/**
 * The last day to give notice, ahead or passed: the end date minus the
 * notice period. Null when the Contract has no end date or no notice
 * deadline. The only place this is worked out (#674); while it's ahead it is
 * also the Contract's Due entry.
 */
export function noticeDeadline(input: {
  endDate: DateInput;
  noticePeriodDays: number | null;
  renewalType: string;
}): CalendarDay | null {
  const end = toDay(input.endDate);
  return end && noticeApplies(input) ? addDays(end, -input.noticePeriodDays!) : null;
}

// Whole-day thresholds only; garbage, negative and fractional entries drop out.
function wholeDayThresholds(value: string | null | undefined): number[] {
  if (!value?.trim()) return [];
  return parseThresholds(value).filter(Number.isInteger);
}

/** How far ahead a record becomes Due: its largest Reminder threshold, else the household default's. */
export function dueSoonWindow(reminderDaysBefore: string | null | undefined, defaultReminderDays: string): number {
  const own = wholeDayThresholds(reminderDaysBefore);
  const days = own.length > 0 ? own : wholeDayThresholds(defaultReminderDays);
  return days.length > 0 ? Math.max(...days) : 0;
}

/** Whether an entry belongs in Needs attention's Due list. */
export function isDue(entry: DueEntry): boolean {
  return entry.state === "due-soon" || entry.state === "overdue";
}

// An entry that's today or ahead: due soon inside the window, later outside it.
function upcoming(
  field: DueField,
  date: CalendarDay,
  daysLeft: number,
  window: number,
  key: DatedLabelKey,
  today: CalendarDay,
): DueEntry {
  return makeEntry(field, date, daysLeft, daysLeft <= window ? "due-soon" : "later", { key, date, today });
}

type ContractDueRecord = Extract<DueRecord, { kind: "contract" }>;

/** The longest interval between Cost reviews: ten years. */
export const MAX_COST_REVIEW_MONTHS = 120;

/** Whether a Contract is one that gets Cost reviews while they are on: not Cancelled, auto-renews, has a cost, and has no notice deadline. */
export function costReviewApplies(record: ContractDueRecord): boolean {
  if (record.status === "CANCELLED" || record.renewalType !== "AUTO_RENEW") return false;
  if (typeof record.cost !== "number" || !(record.cost > 0)) return false;
  return noticeDeadline(record) === null;
}

// The household day a Contract was added. `createdAt` is a moment, not a
// stored calendar date, so its day depends on the household's zone: one added
// just after midnight in Johannesburg is still the day before in UTC.
function addedDay(createdAt: DateInput, timeZone: string | undefined): CalendarDay | null {
  if (createdAt instanceof Date) return dayOf(createdAt.getTime()) && householdDay(createdAt, timeZone ?? "UTC");
  return typeof createdAt === "string" && TIMESTAMP_PATTERN.test(createdAt)
    ? addedDay(new Date(createdAt), timeZone)
    : toDay(createdAt);
}

/**
 * The day a Contract's Cost review falls on (ADR 0005), or null when it has
 * none. It has one when Cost reviews are on and it is not Cancelled,
 * auto-renews, has a cost and has no notice deadline, which already asks the
 * same question. The day is the household's interval after its last Cost
 * review. Never reviewed, it counts from its start date (else the day it was
 * added, in the household's zone) or the day Cost reviews were switched on,
 * whichever is later, so switching them on doesn't make every old Contract
 * Overdue. Its end date plays no part, so renewing doesn't move it.
 */
export function costReviewDay(record: ContractDueRecord, ctx: Pick<DueContext, "costReview">): CalendarDay | null {
  const setting = ctx.costReview;
  if (!setting || !Number.isInteger(setting.intervalMonths)) return null;
  if (setting.intervalMonths < 1 || setting.intervalMonths > MAX_COST_REVIEW_MONTHS) return null;
  if (!costReviewApplies(record)) return null;
  const reviewed = toDay(record.lastCostReviewAt);
  if (reviewed) return addMonths(reviewed, setting.intervalMonths);
  const started = toDay(record.startDate) ?? addedDay(record.createdAt, setting.timeZone);
  const from = [started, toDay(setting.since)].filter((day) => day != null).sort().at(-1);
  return from ? addMonths(from, setting.intervalMonths) : null;
}

function contractEntries(record: ContractDueRecord, ctx: DueContext): DueEntry[] {
  const entries = contractDateEntries(record, ctx);
  const review = costReviewDay(record, ctx);
  if (!review) return entries;
  const daysLeft = daysBetween(ctx.today, review);
  // Once its day passes it is Overdue until someone answers it.
  if (daysLeft < 0) return [...entries, makeEntry("costReview", review, daysLeft, "overdue", { key: "costReviewOverdue", days: -daysLeft })];
  const window = dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays);
  return [...entries, upcoming("costReview", review, daysLeft, window, "costReview", ctx.today)];
}

// The notice deadline or the end date: only ever one of them.
function contractDateEntries(record: ContractDueRecord, ctx: DueContext): DueEntry[] {
  // Enum values match exactly: see the input contract at the top.
  if (record.status === "CANCELLED") return [];
  const end = toDay(record.endDate);
  if (!end) return [];
  const { today } = ctx;
  const window = dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays);

  // The notice deadline while it's today or still ahead, then the end date.
  const deadline = noticeDeadline(record);
  if (deadline) {
    const days = daysBetween(today, deadline);
    if (days >= 0) return [upcoming("noticeDeadline", deadline, days, window, "cancelBy", today)];
  }

  const daysLeft = daysBetween(today, end);
  if (daysLeft >= 0) {
    // An auto-renewing Contract simply carries on, so its end date is never
    // Due: only its notice deadline is.
    if (record.renewalType === "AUTO_RENEW") {
      return [makeEntry("endDate", end, daysLeft, "later", { key: "renews", date: end, today })];
    }
    return [upcoming("endDate", end, daysLeft, window, record.renewalType === "FIXED_TERM" ? "ends" : "expires", today)];
  }

  switch (record.renewalType) {
    case "FIXED_TERM":
      return [makeEntry("endDate", end, daysLeft, "ended", { key: "ended", date: end, today })];
    case "AUTO_RENEW":
      // It carried on into its next Term: Housekeeping, not Due.
      return [makeEntry("endDate", end, daysLeft, "needs-new-end-date", { key: "needsNewEndDate" })];
    default:
      return [makeEntry("endDate", end, daysLeft, "overdue", { key: "expiredAgo", days: -daysLeft })];
  }
}

function warrantyEntries(record: Extract<DueRecord, { kind: "warranty" }>, ctx: DueContext): DueEntry[] {
  const end = toDay(record.warrantyEndDate);
  if (!end) return [];
  const { today } = ctx;
  const daysLeft = daysBetween(today, end);
  if (daysLeft < 0) {
    return [makeEntry("warrantyEndDate", end, daysLeft, "lapsed", { key: "lapsed", date: end, today })];
  }
  const window = dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays);
  return [upcoming("warrantyEndDate", end, daysLeft, window, "ends", today)];
}

type VehicleRecord = Extract<DueRecord, { kind: "vehicle" }>;

interface VehicleDate {
  field: VehicleDueField;
  /** The Vehicle's own date. */
  value: DateInput;
  /** The end of a fixed-term Contract that Covers it. */
  coverEnd: DateInput;
  due: DatedLabelKey;
  passed: Extract<DueLabel, { days: number }>["key"];
}

function vehicleDates({ regoExpiry, insuranceExpiry, nextServiceDue, fixedTermCoverEnds: ends }: VehicleRecord): VehicleDate[] {
  return [
    { field: "regoExpiry", value: regoExpiry, coverEnd: ends?.regoExpiry, due: "regoDue", passed: "regoExpiredAgo" },
    { field: "insuranceExpiry", value: insuranceExpiry, coverEnd: ends?.insuranceExpiry, due: "insuranceDue", passed: "insuranceExpiredAgo" },
    { field: "nextServiceDue", value: nextServiceDue, coverEnd: ends?.nextServiceDue, due: "serviceDue", passed: "serviceOverdue" },
  ];
}

function vehicleEntries(record: VehicleRecord, ctx: DueContext): DueEntry[] {
  // #355 — an Archived Vehicle has no entries. Whatever builds a vehicle
  // DueRecord from a row (vehicleDue in dueRecords.ts, and the Covers
  // builder #456/#487 adds, `vehicleDueRecord(row)`) must pass `archivedAt`
  // through, or a sold Vehicle's dates come back.
  if (record.archivedAt != null) return [];
  const window = dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays);
  const entries: DueEntry[] = [];
  for (const { field, value, coverEnd, due, passed } of vehicleDates(record)) {
    if (record.coveredFields?.includes(field)) {
      const ended = toDay(coverEnd);
      const daysLeft = ended ? daysBetween(ctx.today, ended) : 0;
      if (ended && daysLeft < 0) entries.push(makeEntry(field, ended, daysLeft, "overdue", { key: passed, days: -daysLeft }));
      continue;
    }
    const date = toDay(value);
    if (!date) continue;
    const daysLeft = daysBetween(ctx.today, date);
    entries.push(
      daysLeft < 0
        ? makeEntry(field, date, daysLeft, "overdue", { key: passed, days: -daysLeft })
        : upcoming(field, date, daysLeft, window, due, ctx.today),
    );
  }
  return entries;
}

function tenancyEntries(record: Extract<DueRecord, { kind: "tenancy" }>, ctx: DueContext): DueEntry[] {
  if (record.coveredFields?.includes("leaseEnd")) {
    // #457 — the Covering Contract's entries stand in, unless it was
    // fixed-term and has ended: then the lease needs its new end date.
    const ended = toDay(record.fixedTermCoverEnds?.leaseEnd);
    const daysLeft = ended ? daysBetween(ctx.today, ended) : 0;
    return ended && daysLeft < 0
      ? [makeEntry("leaseEnd", ended, daysLeft, "needs-new-end-date", { key: "leaseEnded" })]
      : [];
  }
  const end = toDay(record.leaseEnd);
  if (!end) return [];
  const daysLeft = daysBetween(ctx.today, end);
  if (daysLeft < 0) {
    // Like an auto-renewing Contract, it needs its new date: Housekeeping, not Due.
    return [makeEntry("leaseEnd", end, daysLeft, "needs-new-end-date", { key: "leaseEnded" })];
  }
  // Its own Reminder thresholds set its window, else the household default's (#388).
  const window = dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays);
  return [upcoming("leaseEnd", end, daysLeft, window, "leaseEnds", ctx.today)];
}

/** Every Due entry of a record, soonest first. Trips are never Due, so they aren't a record kind here. */
export function dueEntries(record: DueRecord, ctx: DueContext): DueEntry[] {
  const entries = (() => {
    switch (record.kind) {
      case "contract":
        return contractEntries(record, ctx);
      case "warranty":
        return warrantyEntries(record, ctx);
      case "vehicle":
        return vehicleEntries(record, ctx);
      case "tenancy":
        return tenancyEntries(record, ctx);
    }
  })();
  return entries.sort((a, b) => a.daysLeft - b.daysLeft);
}
