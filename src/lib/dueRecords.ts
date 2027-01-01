// #384 — the thin layer between the app's rows and the Due policy
// (duePolicy.ts, ADR 0002). Every screen that shows whether something is
// Due — the lists and their cards, the dashboard and Needs attention,
// Search, Upcoming, iCal and the detail-page banners — turns its row into a
// Due record here and asks the policy, so the same record reads the same
// everywhere. Nothing here decides Due itself: it only picks which of the
// policy's entries a screen shows.
//
// Pure and free of runtime imports beyond the policy, so client components
// (the list cards) can use it with a DueContext handed down from the server.

import {
  coveredFieldsOf,
  fixedTermCoverEndsOf,
  isCoveringTenancy,
  vehicleCovers,
  type CoveringContractRow,
  type TenancyContractRow,
} from "@/lib/covers";
import {
  dueEntries,
  isDue,
  type DateInput,
  type DueContext,
  type DueEntry,
  type DueRecord,
  type DueState,
} from "@/lib/duePolicy";
import type { SnoozeFields } from "@/lib/snooze";

export type { DueContext, DueEntry, DueState };

export interface ContractDueRow {
  endDate: DateInput;
  noticePeriodDays: number | null;
  renewalType: string;
  status: string;
  reminderDaysBefore?: string | null;
  /**
   * #243 — what a Cost review reads (ADR 0005). Required, so a query can't
   * leave them out and show a Contract without the Cost review it has
   * everywhere else.
   */
  cost: number | null;
  startDate: DateInput;
  createdAt: DateInput;
  lastCostReviewAt: DateInput;
}

export interface WarrantyDueRow {
  warrantyEndDate: DateInput;
  reminderDaysBefore?: string | null;
}

export interface VehicleDueRow {
  regoExpiry: DateInput;
  insuranceExpiry: DateInput;
  nextServiceDue: DateInput;
  reminderDaysBefore?: string | null;
  /**
   * The Vehicle's linked Contracts that may Cover it (`COVERING_CONTRACTS`
   * in src/lib/covers.ts). Required, so a query can't forget them and give
   * the Vehicle a second Reminder stream next to its Covering Contract's.
   */
  contracts: CoveringContractRow[];
  /**
   * #355 - an Archived Vehicle has no Due entries. Required, not optional,
   * so a query that forgets to select it fails to type-check instead of
   * quietly bringing a sold Vehicle's dates back.
   */
  archivedAt: DateInput;
  /** #354 — carried through to the Reminder plan, which holds a Snoozed Vehicle's Reminders. */
  snoozedUntil?: DateInput;
  snoozedFor?: string | null;
}

export interface TenancyDueRow {
  leaseEnd: Date | null;
  reminderDaysBefore?: string | null;
  /**
   * #457 — the linked Contract, which Covers the Tenancy when its end date is
   * the lease end. Required (null when there's none), so a query can't forget
   * it and give one lease two Due rows and two Reminder streams.
   */
  contract: TenancyContractRow | null;
}

export function contractDue(row: ContractDueRow, ctx: DueContext): DueEntry[] {
  return dueEntries(
    {
      kind: "contract",
      endDate: row.endDate,
      noticePeriodDays: row.noticePeriodDays,
      renewalType: row.renewalType,
      status: row.status,
      reminderDaysBefore: row.reminderDaysBefore,
      cost: row.cost,
      startDate: row.startDate,
      createdAt: row.createdAt,
      lastCostReviewAt: row.lastCostReviewAt,
    },
    ctx,
  );
}

export function warrantyDue(row: WarrantyDueRow, ctx: DueContext): DueEntry[] {
  return dueEntries(
    { kind: "warranty", warrantyEndDate: row.warrantyEndDate, reminderDaysBefore: row.reminderDaysBefore },
    ctx,
  );
}

/**
 * A Vehicle as a Due record: the dates a Covering Contract supplies (#456)
 * are left out of its own entries, since the Contract's entries stand in.
 * Reminders, health and the lists all build the record here.
 */
export function vehicleDueRecord(row: VehicleDueRow): Extract<DueRecord, { kind: "vehicle" }> & SnoozeFields {
  const covers = vehicleCovers(row.contracts);
  return {
    kind: "vehicle",
    regoExpiry: row.regoExpiry,
    insuranceExpiry: row.insuranceExpiry,
    nextServiceDue: row.nextServiceDue,
    reminderDaysBefore: row.reminderDaysBefore,
    coveredFields: coveredFieldsOf(covers),
    fixedTermCoverEnds: fixedTermCoverEndsOf(covers),
    archivedAt: row.archivedAt,
    snoozedUntil: row.snoozedUntil,
    snoozedFor: row.snoozedFor,
  };
}

export function vehicleDue(row: VehicleDueRow, ctx: DueContext): DueEntry[] {
  return dueEntries(vehicleDueRecord(row), ctx);
}

/**
 * A Tenancy as a Due record: while its linked Contract Covers it (#457), the
 * lease end is left out, since the Contract's entries stand in. Reminders,
 * health and the lists all build the record here.
 */
export function tenancyDueRecord(row: TenancyDueRow): Extract<DueRecord, { kind: "tenancy" }> {
  const covered = isCoveringTenancy(row.contract, row.leaseEnd);
  return {
    kind: "tenancy",
    leaseEnd: row.leaseEnd,
    reminderDaysBefore: row.reminderDaysBefore,
    ...(covered
      ? {
          coveredFields: ["leaseEnd" as const],
          ...(row.contract!.renewalType === "FIXED_TERM" ? { fixedTermCoverEnds: { leaseEnd: row.contract!.endDate } } : {}),
        }
      : {}),
  };
}

export function tenancyDue(row: TenancyDueRow, ctx: DueContext): DueEntry[] {
  return dueEntries(tenancyDueRecord(row), ctx);
}

/**
 * The entry a one-badge record shows: the soonest one that is Due, else the
 * soonest. Only a Contract with a Cost review (#243) has a second entry that
 * can be Due behind a first that isn't, such as an end date that has passed
 * and only needs its new date.
 */
export function headlineEntry(entries: DueEntry[]): DueEntry | null {
  return entries.find(isDue) ?? entries[0] ?? null;
}

/**
 * The entries a detail page's banner calls out: Due ones (due soon or
 * overdue), and the Housekeeping one of a record waiting on its new end
 * date. Later, Ended and Lapsed entries only show as the badge.
 */
export function bannerEntries(entries: DueEntry[]): DueEntry[] {
  return entries.filter((entry) => isDue(entry) || entry.state === "needs-new-end-date");
}

/**
 * #405 — whether a detail page's status banner already states the headline
 * entry, so the header badge beside it ("10d left" next to "Expires in 10
 * days") would only repeat it.
 */
export function bannerRepeatsBadge(headline: DueEntry | null, entries: DueEntry[]): boolean {
  if (!headline) return false;
  return bannerEntries(entries).some((e) => e.field === headline.field && e.date === headline.date);
}

type TenancyAgreement = { leaseStart: Date | null; leaseEnd: Date | null; createdAt: Date; deletedAt: Date | null };

// Missing dates sort before any real one.
const time = (date: Date | null) => (date ? date.getTime() : Number.NEGATIVE_INFINITY);

/** Positive when `a` is the more recent lease: latest start, then latest end, then latest entered. */
function compareLeases(a: TenancyAgreement, b: TenancyAgreement): number {
  return (
    time(a.leaseStart) - time(b.leaseStart) ||
    time(a.leaseEnd) - time(b.leaseEnd) ||
    a.createdAt.getTime() - b.createdAt.getTime()
  );
}

/**
 * A Property's current Tenancy: its most recent lease, while rental
 * tracking is on. Most recent means the latest lease start, then the latest
 * lease end, and only then the latest entered, so back-entering an old
 * lease never displaces the running one. Older agreements are history, so
 * their lease ends are never Due. An Archived Property (the household no
 * longer has it) has none either.
 */
export function currentTenancy<T extends TenancyAgreement>(property: {
  isRented: boolean;
  /** Required so no caller can forget it: an Archived Property has no current Tenancy (#355). */
  archivedAt: Date | null;
  rentalAgreements: T[];
}): T | null {
  if (property.archivedAt != null) return null;
  // A Tenancy in Trash is never current (#427), whether or not the caller's
  // query already left it out: its lease end isn't Due, on Upcoming or
  // iCal, and gets no Reminders.
  const live = property.rentalAgreements.filter((a) => a.deletedAt == null);
  if (!property.isRented || live.length === 0) return null;
  return live.reduce((current, a) => (compareLeases(a, current) > 0 ? a : current));
}

/** The rental agreement fields `currentTenancy` and the Due policy need, for a Prisma `select`. */
export const TENANCY_AGREEMENT_SELECT = {
  id: true,
  tenantName: true,
  leaseStart: true,
  leaseEnd: true,
  reminderDaysBefore: true,
  createdAt: true,
  deletedAt: true,
  // #457 — the linked Contract, which may Cover the lease end.
  contract: {
    select: { id: true, title: true, status: true, renewalType: true, extractionPending: true, endDate: true, deletedAt: true },
  },
} as const;

/**
 * A Property's `rentalAgreements` relation for currentTenancy: the Tenancies
 * not in Trash, with the fields it needs. Every caller uses this, so none
 * can forget the Trash filter (currentTenancy also skips any in Trash).
 */
export const LIVE_TENANCY_AGREEMENTS = {
  where: { deletedAt: null },
  select: TENANCY_AGREEMENT_SELECT,
} as const;

/** Where a Warranty's record page is: its Product's, or its Item's once Items are switched on (#380). */
export function warrantyHref(owner: { ownerType: "PRODUCT" | "ITEM"; id: string }): string {
  return `/${owner.ownerType === "ITEM" ? "items" : "products"}/${owner.id}`;
}
