import { getReminderConfig, getHouseholdToday } from "@/lib/appSettings";
import { activeChannels, channelList, memberReach, type MemberReminderState } from "@/lib/notifications/channels";
import { getNotificationLogsByOwner, toSentLogRow } from "@/lib/notifications/logs";
import {
  dayToDate,
  liveFailures,
  noReminderReason,
  type NoReminderReason,
  REMINDER_CHANNELS,
  type ReminderChannel,
  reminderPlan,
  type ReminderPlan,
  type PlannedRecord,
} from "@/lib/notifications/reminderSchedule";
import type { DueContext, VehicleDueField } from "@/lib/duePolicy";
import { loadDueRecords, type LoadedDueRecord } from "@/lib/loadDueRecords";
import { prisma } from "@/lib/prisma";
import { pushDeviceFailing } from "@/lib/notifications/pushStatus";
import type { NotificationOwnerType } from "@/generated/prisma/enums";
import type { NotificationLog } from "@/generated/prisma/client";

/**
 * When the next Reminder goes out: on the next scheduler check (a catch-up
 * is waiting), or on a future day. Never a day in the past (#381).
 */
export type NextReminder = ({ kind: "next-check" } | { kind: "on"; date: Date }) & {
  /** The channels that send this one: where their schedules differ, only some do (#516 review). */
  by: ReminderChannel[];
};

export interface ReminderHealth {
  /** True when a Reminder can still go out for this record: it has a Reminder entry and thresholds, and isn't on hold. */
  enabled: boolean;
  /** #806 — why this record has nothing to be reminded of; null when it has, or has no date. */
  noReminder: NoReminderReason | null;
  /** The record Needs review: its Reminders are held until someone confirms it. */
  onHold: boolean;
  /** #354 — the day a Snoozed record's Reminders resume, while it's Snoozed. */
  snoozedUntil: Date | null;
  thresholds: number[];
  /** Null when no Reminder is left (or Reminders aren't enabled). */
  nextReminder: NextReminder | null;
  /** #800 — the channels that reach the member looking, not everyone's. */
  channels: { email: boolean; ntfy: boolean; webhook: boolean; push: boolean };
  deliveryReady: boolean;
  /** #800 — whether Reminders reach the member looking, and if not, why. */
  memberState?: MemberReminderState;
  lastSent: { channel: string; thresholdDays: number; sentAt: Date } | null;
  /** The latest failed attempt for the current date that no later send has replaced. */
  lastFailure: { channel: string; thresholdDays: number; sentAt: Date; error: string | null } | null;
}

export type ReminderHealthRecord = PlannedRecord;

type Channels = ReminderHealth["channels"];

const newestFirst = (a: NotificationLog, b: NotificationLog) => b.sentAt.getTime() - a.sentAt.getTime();

// The health of one entry (a Contract's, Warranty's or Tenancy's single
// entry, or one of a Vehicle's dates), read off the same Reminder plan the
// scheduler uses.
function summarize(
  plan: ReminderPlan,
  field: VehicleDueField | undefined,
  logs: NotificationLog[],
  channels: Channels,
  householdChannels: Channels = channels,
): Omit<ReminderHealth, "noReminder"> {
  const planned = field ? plan.entries.find((e) => e.entry.field === field) : plan.entries[0];
  // A Vehicle's card covers one date; a Contract's history spans its notice
  // deadline and end date.
  const ownLogs = field ? logs.filter((l) => l.field === field) : logs;

  let nextReminder: NextReminder | null = null;
  if (planned) {
    // Nothing reaches this member: show the household's next one. With nothing
    // configured yet, show what would happen once a channel is.
    const considered =
      [channelList(channels), channelList(householdChannels)].find((list) => list.length > 0) ?? [...REMINDER_CHANNELS];
    const schedules = considered.map((channel) => ({
      channel,
      ...planned.schedule[channel],
    }));
    const sendingNow = schedules.filter((s) => s.sendNow != null).map((s) => s.channel);
    if (sendingNow.length > 0) {
      nextReminder = { kind: "next-check", by: sendingNow };
    } else {
      const days = schedules.map((s) => s.nextReminderOn).filter((d): d is string => d != null).sort();
      if (days.length > 0) {
        const by = schedules.filter((s) => s.nextReminderOn === days[0]).map((s) => s.channel);
        nextReminder = { kind: "on", date: dayToDate(days[0]), by };
      }
    }
  }

  const lastSentLog = ownLogs.filter((l) => l.status === "SENT").sort(newestFirst)[0];
  const current = planned
    ? ownLogs.filter((l) => l.field === planned.entry.field && l.dueDate?.getTime() === dayToDate(planned.entry.date).getTime())
    : [];
  const lastFailureLog = liveFailures(current).sort(newestFirst)[0];

  const deliveryReady = channelList(channels).length > 0;
  return {
    enabled: !plan.held && !plan.snoozedUntil && planned != null && plan.thresholds.length > 0,
    onHold: plan.held,
    snoozedUntil: plan.snoozedUntil ? dayToDate(plan.snoozedUntil) : null,
    thresholds: plan.thresholds,
    nextReminder,
    channels,
    deliveryReady,
    lastSent: lastSentLog
      ? { channel: lastSentLog.channel, thresholdDays: lastSentLog.thresholdDays, sentAt: lastSentLog.sentAt }
      : null,
    lastFailure: lastFailureLog
      ? {
          channel: lastFailureLog.channel,
          thresholdDays: lastFailureLog.thresholdDays,
          sentAt: lastFailureLog.sentAt,
          error: lastFailureLog.error,
        }
      : null,
  };
}

async function loadContext(
  userId: string | undefined,
  // The caller's Due context when it has already loaded one (#675), so a page loads it once.
  given?: DueContext,
): Promise<{ ctx: DueContext; channels: Channels; reach: Awaited<ReturnType<typeof memberReach>> }> {
  const [{ defaultDays }, today, active] = await Promise.all([
    given ? { defaultDays: given.defaultReminderDays } : getReminderConfig(),
    given ? given.today : getHouseholdToday(),
    // The channels the scheduler will really send on (#387 review).
    activeChannels(),
  ]);
  const { email, ntfy, webhook, push } = active;
  return {
    ctx: given ?? { today, defaultReminderDays: defaultDays },
    channels: { email, ntfy, webhook, push },
    reach: await memberReach(active, userId),
  };
}

/**
 * Computes the reminder-health block shown on contract/product/vehicle
 * detail pages, and on a Property's page for its current Tenancy (#201, #388) — "is a reminder actually going to fire, and did the
 * last one work" rather than just "is a date set". It reads the same
 * Reminder schedule the scheduler sends from (#387), so the two agree.
 */
export async function getReminderHealth(params: {
  ownerType: NotificationOwnerType;
  ownerId: string;
  record: ReminderHealthRecord;
  /** Vehicle only: which of its dates this card is about. */
  field?: VehicleDueField;
  /** #800 — the member looking, whose own push and email count. */
  userId?: string;
}): Promise<ReminderHealth> {
  const [health] = await getReminderHealths({ ...params, fields: [params.field] });
  return health;
}

/**
 * The same read-out for several of a record's dates at once (#675): one
 * health per entry of `fields`, in that order, from one load of the Due
 * context, the channels and the sent log. A detail view passes the context
 * it already loaded.
 */
export async function getReminderHealths(params: {
  ownerType: NotificationOwnerType;
  ownerId: string;
  record: ReminderHealthRecord;
  /** A Vehicle's dates; `[undefined]` for a record with a single card. */
  fields: (VehicleDueField | undefined)[];
  userId?: string;
  context?: DueContext;
}): Promise<ReminderHealth[]> {
  const [{ ctx, channels, reach }, logsByOwner] = await Promise.all([
    loadContext(params.userId, params.context),
    getNotificationLogsByOwner(params.ownerType, [params.ownerId]),
  ]);
  const logs = logsByOwner.get(params.ownerId) ?? [];
  const plan = reminderPlan(params.record, ctx, logs.map(toSentLogRow));
  return params.fields.map((field) => ({
    ...summarize(plan, field, logs, reach.channels, channels),
    noReminder: noReminderReason(params.record, ctx, field),
    memberState: reach.state,
  }));
}

export interface UncoveredRecord {
  ownerType: NotificationOwnerType;
  title: string;
  href: string;
  /** Why this record has no working reminder coverage right now. */
  reason: "No reminder thresholds set" | "Last delivery attempt failed";
}

export interface HouseholdReminderHealth {
  /** Every member's channels: this card is about the household. */
  channels: { email: boolean; ntfy: boolean; webhook: boolean; push: boolean };
  deliveryReady: boolean;
  /** #800 — whether Reminders reach the member looking, and if not, why. */
  memberState?: MemberReminderState;
  /** Last 30 days, across every channel and record. */
  recentSent: number;
  recentFailed: number;
  /** #375 — subscribed devices, and those whose last push failed. */
  pushDevices: { total: number; failing: number };
  /** Most recent SENT or FAILED log across the household — the closest
   * proxy for "did the scheduler do anything lately" available without a
   * dedicated job-run log (no job runner exists yet, see #250). */
  lastActivityAt: Date | null;
  /** Records with a Reminder entry within 90 days that have no working
   * path to a delivered reminder — only computed when at least one channel
   * is configured, since with none configured every record is equally
   * uncovered for the same one reason. */
  uncovered: UncoveredRecord[];
}

const UNCOVERED_HORIZON_DAYS = 90;

/** How the roll-up names a record, and where it links. */
function titleAndHref(loaded: LoadedDueRecord): [title: string, href: string] {
  switch (loaded.kind) {
    case "contract":
      return [loaded.row.title, `/contracts/${loaded.id}`];
    case "warranty":
      return [loaded.row.description, `/products/${loaded.id}`];
    case "vehicle":
      return [loaded.row.label, `/vehicles/${loaded.id}`];
    case "tenancy":
      return [`${loaded.row.propertyLabel} · Lease`, `/home/${loaded.row.propertyId}`];
  }
}

const VEHICLE_FIELD_TITLES: Record<VehicleDueField, string> = {
  regoExpiry: "Registration",
  insuranceExpiry: "Insurance",
  nextServiceDue: "Service",
};

/**
 * Household-wide rollup of the same signals ReminderHealthCard shows per
 * record (#292) — so confirming "reminders are actually working" doesn't
 * require opening every record that happens to be expiring soon. Built on
 * the same Reminder plan as the card and the scheduler.
 */
export async function getHouseholdReminderHealth(userId?: string): Promise<HouseholdReminderHealth> {
  const { ctx, channels, reach } = await loadContext(userId);
  const deliveryReady = channelList(channels).length > 0;

  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [recentSent, recentFailed, lastLog, pushRows] = await Promise.all([
    prisma.notificationLog.count({ where: { status: "SENT", sentAt: { gte: since } } }),
    prisma.notificationLog.count({ where: { status: "FAILED", sentAt: { gte: since } } }),
    prisma.notificationLog.findFirst({ orderBy: { sentAt: "desc" }, select: { sentAt: true } }),
    prisma.pushSubscription.findMany({ select: { lastSuccessAt: true, lastFailureAt: true } }),
  ]);
  const pushDevices = {
    total: pushRows.length,
    failing: pushRows.filter(pushDeviceFailing).length,
  };

  const uncovered: UncoveredRecord[] = [];
  if (deliveryReady) {
    const { records } = await loadDueRecords({ context: ctx });
    const logsByType = new Map(
      await Promise.all(
        (["CONTRACT", "PRODUCT", "VEHICLE", "TENANCY"] as const).map(
          async (ownerType) =>
            [
              ownerType,
              await getNotificationLogsByOwner(
                ownerType,
                records.filter((r) => r.ownerType === ownerType).map((r) => r.id),
              ),
            ] as const,
        ),
      ),
    );

    function check(
      ownerType: NotificationOwnerType,
      record: ReminderHealthRecord,
      logs: NotificationLog[],
      title: string,
      href: string,
    ) {
      const plan = reminderPlan(record, ctx, logs.map(toSentLogRow));
      for (const { entry } of plan.entries) {
        if (entry.daysLeft > UNCOVERED_HORIZON_DAYS) continue;
        const field = record.kind === "vehicle" ? (entry.field as VehicleDueField) : undefined;
        const entryTitle = field ? `${title} · ${VEHICLE_FIELD_TITLES[field]}` : title;
        if (plan.thresholds.length === 0) {
          uncovered.push({ ownerType, title: entryTitle, href, reason: "No reminder thresholds set" });
        } else if (summarize(plan, field, logs, channels).lastFailure) {
          uncovered.push({ ownerType, title: entryTitle, href, reason: "Last delivery attempt failed" });
        }
      }
    }

    for (const loaded of records) {
      const logs = logsByType.get(loaded.ownerType)?.get(loaded.id) ?? [];
      check(loaded.ownerType, loaded.record, logs, ...titleAndHref(loaded));
    }
  }

  return {
    channels,
    deliveryReady,
    memberState: reach.state,
    recentSent,
    recentFailed,
    pushDevices,
    lastActivityAt: lastLog?.sentAt ?? null,
    uncovered,
  };
}
