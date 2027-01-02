import { prisma } from "@/lib/prisma";
import { getDueContext } from "@/lib/appSettings";
import { daysBetween, type CalendarDay } from "@/lib/duePolicy";
import { buildPushReminder } from "@/lib/notifications/reminderContent";
import { plannedReminderRecords } from "@/lib/notifications/reminderRecords";
import { upcomingReminderDays } from "@/lib/notifications/reminderSchedule";

// #375 — Reminders the phone app schedules on the device itself, where its
// WebView has no Web Push. The app asks for the days ahead each time it
// opens and replaces what it had scheduled, so a moved date, a Snooze or a
// renewal shows up the next time the member opens Hearth.

/** How far ahead the app schedules. */
export const DEVICE_REMINDER_HORIZON_DAYS = 120;
/**
 * How many the server sends from tomorrow on. The app keeps at most 60 (iOS
 * allows 64 pending), counted after it drops any whose time today has gone,
 * so today's are sent on top of these: however many there are, they can't
 * crowd out the days ahead.
 */
export const DEVICE_REMINDER_FETCH_LIMIT = 80;

/** One Reminder for the app to schedule: a household day, and what it says. */
export interface DeviceReminder {
  /** Stable for the same record, date and threshold, so the app can tell them apart. */
  key: string;
  day: CalendarDay;
  title: string;
  body: string;
  /** A path on this server, as Web Push uses. */
  url: string;
}

/**
 * The household's Reminders over the next DEVICE_REMINDER_HORIZON_DAYS, soonest
 * first, worded as Web Push words them (no tenant names) in the member's own
 * date format. Household-wide, like every other channel.
 */
export async function deviceReminderSchedule(userId: string): Promise<DeviceReminder[]> {
  const [ctx, user] = await Promise.all([
    getDueContext(),
    prisma.user.findUnique({ where: { id: userId }, select: { dateFormat: true } }),
  ]);
  const { today } = ctx;
  const records = await plannedReminderRecords(ctx);
  const reminders = records.flatMap(({ ownerType, ownerId, plan, content }) =>
    upcomingReminderDays(plan, today, DEVICE_REMINDER_HORIZON_DAYS).map(({ entry, thresholdDays, day }) => {
      const { title, body, url } = buildPushReminder({
        ...content(entry),
        // On the day it shows, the Reminder counts from that day.
        daysRemaining: entry.daysLeft - daysBetween(today, day),
        dateFormat: user?.dateFormat ?? null,
        appUrl: null,
      });
      return { key: `${ownerType}:${ownerId}:${entry.field}:${entry.date}:${thresholdDays}`, day, title, body, url };
    }),
  );
  return limitDeviceReminders(reminders, today);
}

/**
 * Soonest first: all of today's, then up to DEVICE_REMINDER_FETCH_LIMIT from
 * tomorrow on. Today's time may already have gone on the phone, which the
 * server can't tell, so they don't count toward the limit.
 */
export function limitDeviceReminders(reminders: DeviceReminder[], today: CalendarDay): DeviceReminder[] {
  const sorted = [...reminders].sort((a, b) => a.day.localeCompare(b.day) || a.key.localeCompare(b.key));
  const todays = sorted.filter((r) => r.day <= today);
  return [...todays, ...sorted.slice(todays.length, todays.length + DEVICE_REMINDER_FETCH_LIMIT)];
}
