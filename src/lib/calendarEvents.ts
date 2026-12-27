import { prisma } from "@/lib/prisma";
import { addDays, calendarDayOf, noticeDeadline, type CalendarDay, type DueContext, type DueEntry } from "@/lib/duePolicy";
import { dayStart } from "@/lib/listDue";
import { warrantyHref } from "@/lib/dueRecords";
import { loadDueRecords, type LoadedDueRecord } from "@/lib/loadDueRecords";
import { activeSnoozeUntil } from "@/lib/snooze";

export type CalendarKind =
  | "contract"
  | "warranty"
  | "vehicle"
  | "serviceRecord"
  | "trip"
  | "maintenanceRecord"
  | "tenancy";

export interface CalendarEvent {
  /**
   * Stable for the same record and date field. It's the iCal feed's UID, so it
   * must never change: a calendar app would show the event twice.
   */
  id: string;
  date: CalendarDay;
  endDate?: CalendarDay;
  title: string;
  subtitle?: string;
  href: string;
  kind: CalendarKind;
  /**
   * #384 — the Due entry behind the event, whose state and label its badge
   * shows. Absent for Trips and for Service and Maintenance records, which
   * are never Due (records of finished work have no state, #402).
   */
  entry?: DueEntry;
  /** #354 — the day a Snoozed record comes back: Upcoming still lists its dates, marked Snoozed. */
  snoozedUntil?: CalendarDay;
  /** The iCal feed's wording, which has no badge or record-type tag beside it to say what the date is. */
  feed: {
    summary: string;
    description?: string;
    /** A Trip booking's own start and end, which can carry times. Other events last the whole day. */
    times?: { start: Date; end: Date };
  };
}

/** The record-type tag Upcoming shows, in the glossary's nouns. */
export function calendarKindLabel(kind: CalendarKind): string {
  switch (kind) {
    case "contract":
      return "Contract";
    case "warranty":
      return "Warranty";
    case "vehicle":
      return "Vehicle";
    case "serviceRecord":
      return "Service record";
    case "trip":
      return "Trip";
    case "maintenanceRecord":
      return "Maintenance record";
    case "tenancy":
      return "Tenancy";
  }
}

// The date's name only: the badge beside it says what's happening
// ("Registration due 8 Nov"), from the Due policy.
const VEHICLE_TITLES = new Map<string, string>([
  ["regoExpiry", "Registration"],
  ["insuranceExpiry", "Insurance"],
  ["nextServiceDue", "Service"],
]);

// A Vehicle date's event id, and its wording in the iCal feed.
const VEHICLE_FEED = new Map<string, { id: string; summary: string }>([
  ["regoExpiry", { id: "vehicle-rego", summary: "registration expires" }],
  ["insuranceExpiry", { id: "vehicle-ins", summary: "insurance expires" }],
  ["nextServiceDue", { id: "vehicle-service", summary: "service due" }],
]);

/**
 * A Contract's notice deadline and end date. Its Due entry is only ever one
 * of them (the deadline while that's ahead), so the other shows without a
 * badge: the end date still to come, or, in the feed, a deadline that has passed.
 */
function contractEvents({ row, entries }: Extract<LoadedDueRecord, { kind: "contract" }>): CalendarEvent[] {
  // Only a manual-renewal Contract expires: a fixed-term one ends and an
  // auto-renewing one renews (GLOSSARY.md).
  const verb = row.renewalType === "AUTO_RENEW" ? "renews" : row.renewalType === "FIXED_TERM" ? "ends" : "expires";
  const dates = [
    { field: "noticeDeadline", id: `contract-${row.id}-notice`, date: noticeDeadline(row), name: "Last day to give notice", summary: "last day to give notice" },
    { field: "endDate", id: `contract-${row.id}`, date: calendarDayOf(row.endDate), name: "End date", summary: verb },
    // #243 — its Cost review (ADR 0005), when it has one.
    { field: "costReview", id: `contract-${row.id}-cost-review`, date: entries.find((e) => e.field === "costReview")?.date ?? null, name: "Cost review", summary: "cost review" },
  ];
  return dates.flatMap(({ field, id, date, name, summary }) =>
    date
      ? [
          {
            id,
            date,
            title: row.title,
            subtitle: `${name} · ${row.provider}`,
            href: `/contracts/${row.id}`,
            kind: "contract" as const,
            entry: entries.find((e) => e.field === field),
            feed: { summary: `${row.title} (${summary})`, description: row.provider },
          },
        ]
      : [],
  );
}

/** The events of one Due record's dates, past and ahead. */
function dueRecordEvents(loaded: LoadedDueRecord): CalendarEvent[] {
  // A Covered date is its Contract's own event, so it's left out here. That
  // still holds once a fixed-term Contract has ended: the Due policy then
  // gives the Vehicle or Tenancy an Overdue entry on the Contract's end date,
  // which would show that day twice.
  const covered: readonly string[] = ("coveredFields" in loaded.record && loaded.record.coveredFields) || [];
  const entries = loaded.entries.filter((e) => !covered.includes(e.field));
  switch (loaded.kind) {
    case "contract":
      return contractEvents(loaded);
    case "warranty": {
      const { id, description, manufacturer } = loaded.row;
      return entries.map((entry) => ({
        id: `product-${id}`,
        date: entry.date,
        title: description,
        subtitle: manufacturer ?? undefined,
        href: warrantyHref(loaded),
        kind: "warranty",
        entry,
        feed: { summary: `${description} warranty ends`, description: manufacturer ?? undefined },
      }));
    }
    case "vehicle": {
      const { id, label } = loaded.row;
      return entries.map((entry) => ({
        id: `${VEHICLE_FEED.get(entry.field)?.id ?? entry.field}-${id}`,
        date: entry.date,
        title: `${label} · ${VEHICLE_TITLES.get(entry.field) ?? entry.field}`,
        href: `/vehicles/${id}`,
        kind: "vehicle",
        entry,
        feed: { summary: `${label} ${VEHICLE_FEED.get(entry.field)?.summary ?? entry.field}` },
      }));
    }
    case "tenancy": {
      const { propertyId, propertyLabel, tenancy } = loaded.row;
      return entries.map((entry) => ({
        id: `lease-${tenancy.id}`,
        date: entry.date,
        title: `${propertyLabel} · Lease end`,
        subtitle: tenancy.tenantName ?? undefined,
        href: `/home/${propertyId}/rental`,
        kind: "tenancy",
        entry,
        feed: { summary: `${propertyLabel} lease ends`, description: tenancy.tenantName ?? undefined },
      }));
    }
  }
}

/** The days to collect events for, inclusive. A missing end has no limit. */
interface DayRange {
  from?: CalendarDay;
  until?: CalendarDay;
}

/**
 * Upcoming (#402): the household's dated things from `ctx.today` to
 * `until`, inclusive. No history: anything Overdue is in Needs attention
 * instead, and a Trip shows while any of it is still ahead.
 *
 * Household-wide: Upcoming shows everything the household tracks, not just
 * the rows the viewing user happened to create. Filtering these by
 * `createdById` gave each member a different, silently incomplete calendar.
 */
export function getCalendarEvents(
  enabledModules: Set<string>,
  ctx: DueContext,
  until: CalendarDay,
): Promise<CalendarEvent[]> {
  return collectEvents(enabledModules, ctx, { from: ctx.today, until });
}

/**
 * The iCal feed (#674): the same events as Upcoming, with no horizon and with
 * past dates kept, since calendar apps show history.
 */
export function getCalendarFeedEvents(enabledModules: Set<string>, ctx: DueContext): Promise<CalendarEvent[]> {
  return collectEvents(enabledModules, ctx, {});
}

async function collectEvents(
  enabledModules: Set<string>,
  ctx: DueContext,
  { from, until }: DayRange,
): Promise<CalendarEvent[]> {
  const inRange = (day: CalendarDay | null): day is CalendarDay =>
    day != null && (!from || day >= from) && (!until || day <= until);
  // Rough narrowing only; the day checks below decide (ADR 0002).
  const dated = from ? { gte: dayStart(from) } : { not: null };

  const { records } = await loadDueRecords({ context: ctx });
  const events = records.flatMap((loaded) => {
    const snoozedUntil = activeSnoozeUntil(loaded.record, ctx.today) ?? undefined;
    return dueRecordEvents(loaded)
      .filter((event) => inRange(event.date))
      // Only a date with a Due entry can be Snoozed.
      .map((event) => (event.entry ? { ...event, snoozedUntil } : event));
  });

  if (enabledModules.has("VEHICLES")) {
    const serviceRecords = await prisma.vehicleItem.findMany({
      where: { deletedAt: null, date: dated, vehicle: { deletedAt: null, archivedAt: null } },
      select: { id: true, title: true, date: true, vehicle: { select: { id: true, label: true } } },
    });
    for (const item of serviceRecords) {
      const day = calendarDayOf(item.date);
      if (!inRange(day)) continue;
      events.push({
        id: `vehicleitem-${item.id}`,
        date: day,
        title: item.title,
        subtitle: item.vehicle.label,
        href: `/vehicles/${item.vehicle.id}`,
        kind: "serviceRecord",
        feed: { summary: `${item.title} (${item.vehicle.label})` },
      });
    }
  }

  if (enabledModules.has("TRAVEL")) {
    const segments = await prisma.tripSegment.findMany({
      where: { startDate: { not: null }, deletedAt: null, trip: { deletedAt: null } },
      include: { trip: { select: { id: true, title: true } } },
    });
    for (const s of segments) {
      const start = calendarDayOf(s.startDate);
      const end = calendarDayOf(s.endDate) ?? undefined;
      // A Trip segment shows while any of it is still ahead: a stay that
      // began last week and ends tomorrow is upcoming, one that ended isn't.
      if (!s.startDate || !start || (until && start > until) || (from && (end ?? start) < from)) continue;
      events.push({
        id: `segment-${s.id}`,
        date: from && start < from ? from : start,
        endDate: end,
        title: s.title,
        subtitle: s.trip.title,
        href: `/travel/${s.trip.id}`,
        kind: "trip",
        feed: {
          summary: `${s.title} (${s.trip.title})`,
          times: { start: s.startDate, end: s.endDate ?? new Date(s.startDate.getTime() + 86_400_000) },
        },
      });
    }
  }

  if (enabledModules.has("HOME")) {
    const homeItems = await prisma.homeItem.findMany({
      where: { deletedAt: null, date: dated, property: { deletedAt: null, archivedAt: null } },
      include: { property: { select: { id: true, label: true } } },
    });
    for (const item of homeItems) {
      const day = calendarDayOf(item.date);
      if (!inRange(day)) continue;
      events.push({
        id: `homeitem-${item.id}`,
        date: day,
        title: item.title,
        subtitle: item.property.label,
        href: `/home/${item.property.id}`,
        kind: "maintenanceRecord",
        feed: { summary: `${item.title} (${item.property.label})` },
      });
    }
  }

  return events.sort((a, b) => a.date.localeCompare(b.date));
}

// How far ahead Upcoming looks for the next event when its range is empty.
export const MAX_UPCOMING_DAYS = 36_500;

/** #819 — the first event on or after today, however far off, for an empty range to name. */
export async function getNextCalendarEvent(enabledModules: Set<string>, ctx: DueContext): Promise<CalendarEvent | null> {
  const [next] = await getCalendarEvents(enabledModules, ctx, addDays(ctx.today, MAX_UPCOMING_DAYS));
  return next ?? null;
}

/**
 * #943 — the first Due entry on or after today that isn't Snoozed, for the
 * dashboard's empty Due list to name. Trips and Service records are never
 * Due, and Snoozing is asking not to hear about a record yet.
 */
export async function getNextDueEvent(enabledModules: Set<string>, ctx: DueContext): Promise<CalendarEvent | null> {
  const events = await getCalendarEvents(enabledModules, ctx, addDays(ctx.today, MAX_UPCOMING_DAYS));
  return events.find((event) => event.entry && !event.snoozedUntil) ?? null;
}
