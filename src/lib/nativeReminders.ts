import { Capacitor, registerPlugin } from "@capacitor/core";
import type { LocalNotificationSchema, LocalNotificationsPlugin } from "@capacitor/local-notifications";
import type { DeviceReminder } from "@/lib/notifications/deviceReminders";
import {
  createPhoneReminders,
  DeviceAppNotAnswering,
  DeviceNotificationsOff,
  DeviceRemindersSuperseded,
  PHONE_REMINDER_LIMIT,
  phoneNotifications,
  type PhoneReminder,
  type PhoneReminderTicket,
} from "@/lib/phoneReminders";

export {
  DeviceAppNotAnswering,
  DeviceNotificationsOff,
  DeviceRemindersStorageUnavailable,
  DeviceRemindersSuperseded,
  NATIVE_ANSWER_MS,
} from "@/lib/phoneReminders";

// #375 — Reminders in the phone app. Its WebView (connected to this server)
// has no Web Push, so the app schedules the household's Reminders for the
// days ahead as local notifications, and replaces them each time it opens.
// Client-only. The scheduler itself is phoneReminders.ts, which standalone mode
// shares; each mode's are tracked separately, by the ids kept here and by
// their extra.source tag.

/** Which member turned this on, on this device. */
const USER_KEY = "hearth.deviceReminders.user";
/** The ids this page scheduled, so it cancels only its own. */
const IDS_KEY = "hearth.deviceReminders.ids";
/** Tags every notification this page schedules, so a cancel can find them without storage. */
const SOURCE = "hearth-server";

let plugin: LocalNotificationsPlugin | null = null;
function localNotifications(): LocalNotificationsPlugin {
  plugin ??= registerPlugin<LocalNotificationsPlugin>("LocalNotifications");
  return plugin;
}

/** Whether this page runs in the phone app, with its notifications plugin. */
export function deviceRemindersAvailable(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("LocalNotifications");
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * A failed write is left alone. A lost ids write is covered: a cancel or the next
 * sync also finds this page's Reminders by their tag. A lost
 * "on" isn't, so scheduleDeviceReminders refuses without it.
 */
function write(key: string, value: string | null): void {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage blocked or full.
  }
}

/** The member who turned device Reminders on here, or null. */
export function deviceRemindersUser(): string | null {
  return read(USER_KEY);
}

function storedIds(): number[] {
  try {
    const ids: unknown = JSON.parse(read(IDS_KEY) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id): id is number => Number.isInteger(id)) : [];
  } catch {
    return [];
  }
}

/**
 * A positive 31-bit id from a Reminder's key (FNV-1a), as both platforms want.
 * Two keys hashing alike would share one notification; at 80 keys a sync
 * that's a one-in-millions chance, and the loss is one Reminder.
 */
export function notificationId(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 1) || 1;
}

/** Only a path on this server opens from a notification. */
export function safeReminderPath(url: unknown): string | null {
  return typeof url === "string" && url.startsWith("/") && !url.startsWith("//") && !url.includes("\\") ? url : null;
}

export const DEVICE_REMINDER_LIMIT = PHONE_REMINDER_LIMIT;

function toPhoneReminder({ key, day, title, body, url }: DeviceReminder): PhoneReminder {
  return { id: notificationId(`server:${key}`), day, title, body, extra: { url } };
}

/** The notifications to schedule: the soonest DEVICE_REMINDER_LIMIT still to come. */
export function notificationsFor(reminders: DeviceReminder[], now: Date): LocalNotificationSchema[] {
  return phoneNotifications(reminders.map(toPhoneReminder), SOURCE, DEVICE_REMINDER_LIMIT, now);
}

/** Syncs kept current here (keepDeviceRemindersCurrent), to be run again now. */
const resyncs = new Set<() => void>();

const phone = createPhoneReminders({
  plugin: localNotifications,
  platform: () => Capacitor.getPlatform(),
  source: SOURCE,
  ids: { read: storedIds, write: (ids) => write(IDS_KEY, ids && JSON.stringify(ids)) },
  on: { read: deviceRemindersUser, write: (user) => write(USER_KEY, user) },
  notificationsOff: noteNotificationsOff,
  onOvertaken: () => resyncs.forEach((resync) => resync()),
});

/** Taken when a sync's fetch begins; scheduleDeviceReminders checks it once the fetch is back. */
export type DeviceReminderSyncTicket = PhoneReminderTicket;

export function startDeviceReminderSync(): DeviceReminderSyncTicket {
  return phone.start();
}

/**
 * Cancels what this page scheduled. "On" is kept, so the member's next visit
 * schedules again. If the app answers too late this fails, but the cancel is
 * still made, then `onLateCancel` runs.
 */
export function cancelDeviceReminders(onLateCancel?: () => void): Promise<void> {
  return deviceRemindersAvailable() ? phone.cancel(onLateCancel) : Promise.resolve();
}

// #898 — notifications can be turned off for Hearth in the phone's Settings
// after Reminders were turned on here. Nothing shows then, though "on" is
// still saved and the notifications are still scheduled.
let notificationsOff = false;
const offListeners = new Set<() => void>();

/** Whether the phone's Settings had notifications off for Hearth when last checked. */
export function deviceNotificationsOff(): boolean {
  return notificationsOff;
}

/**
 * Asks the phone. Anything but "granted" is off: Android answers "prompt" for
 * a permission taken away in Settings. A check that fails says nothing new, so
 * the last answer stands. Throws DeviceAppNotAnswering if the app doesn't answer.
 */
async function checkNotificationsOff(): Promise<boolean> {
  return noteNotificationsOff(await phone.permission());
}

function noteNotificationsOff(display: string | null): boolean {
  const off = display ? display !== "granted" : notificationsOff;
  if (off !== notificationsOff) {
    notificationsOff = off;
    offListeners.forEach((listener) => listener());
  }
  return off;
}

/** Checks now and each time the app comes back into view, and calls `onChange` when the answer changes. Returns a stopper. */
export function watchDeviceNotifications(onChange: () => void): () => void {
  if (!deviceRemindersAvailable()) return () => {};
  function onVisible() {
    if (document.visibilityState !== "visible") return;
    void checkNotificationsOff().catch(async (error: unknown) => {
      // No answer says nothing new. A late one still counts: nothing waits on the watcher.
      if (!(error instanceof DeviceAppNotAnswering)) return;
      const late = await error.answered;
      noteNotificationsOff(typeof late === "string" ? late : null);
    });
  }
  offListeners.add(onChange);
  onVisible();
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    offListeners.delete(onChange);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

/** Asks for notification permission. Whether it's granted. */
export async function allowDeviceNotifications(): Promise<boolean> {
  if ((await phone.permission()) === "granted") return true;
  // No time limit here: the person may take a while over the prompt.
  return (await localNotifications().requestPermissions()).display === "granted";
}

/**
 * Replaces this page's scheduled Reminders with `reminders`, for `userId`,
 * unless `ticket` (startDeviceReminderSync() when the fetch began) has been
 * superseded. The number scheduled.
 */
export function scheduleDeviceReminders(
  userId: string,
  reminders: DeviceReminder[],
  ticket: DeviceReminderSyncTicket,
): Promise<number> {
  return phone.replace(reminders.map(toPhoneReminder), userId, ticket);
}

/** Turns device Reminders off here. If the cancel fails they stay on, so Turn off is still offered. */
export function turnOffDeviceReminders(): Promise<void> {
  return phone.turnOff();
}

/**
 * On opening the app as `userId`: whether that member's Reminders are on
 * here, to be kept current. If not, any left on the phone go: another
 * member's are turned off, and ones nothing remembers (storage cleared or
 * blocked since they were scheduled) are found by their tag and cancelled.
 */
export function claimDeviceReminders(userId: string): boolean {
  if (!deviceRemindersAvailable()) return false;
  const owner = deviceRemindersUser();
  if (owner === userId) return true;
  void (owner ? turnOffDeviceReminders() : cancelDeviceReminders()).catch(() => {});
  return false;
}

/** At most one resync an hour when the app comes back into view. */
export const RESYNC_MS = 60 * 60 * 1000;
/** After a failed sync, how soon to try again; doubles each time, up to RESYNC_MS. */
export const RETRY_MS = 60 * 1000;

/**
 * Keeps `userId`'s Reminders here current: syncs now, when the app comes
 * back into view (at most hourly), and soon after a failure, backing off to
 * hourly. A sync overtaken by a cancel or a newer sync isn't retried. Returns
 * a stopper.
 */
export function keepDeviceRemindersCurrent(
  userId: string,
  sync: () => Promise<{ error?: string } | null>,
): () => void {
  /** No sync before this: an hour after a success, the backoff after a failure. */
  let nextAt = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let retryMs = RETRY_MS;
  let stopped = false;
  function failed(error?: unknown) {
    if (error instanceof DeviceRemindersSuperseded || error instanceof DeviceNotificationsOff) {
      // Not a failure: something else changed them, or the phone's Settings
      // have notifications off. The next view syncs.
      nextAt = 0;
      return;
    }
    // What was scheduled stays (scheduleDeviceReminders); try again soon
    // rather than in an hour, and not sooner on every return to the app.
    nextAt = Date.now() + retryMs;
    if (stopped || retry) return;
    retry = setTimeout(() => {
      retry = undefined;
      run();
    }, retryMs);
    retryMs = Math.min(retryMs * 2, RESYNC_MS);
  }
  function run() {
    if (stopped || Date.now() < nextAt) return;
    // Turned off or signed out here since: nothing to keep current.
    if (deviceRemindersUser() !== userId) return;
    nextAt = Date.now() + RESYNC_MS;
    sync().then((result) => {
      if (result?.error) failed();
      else retryMs = RETRY_MS;
    }, failed);
  }
  function onVisible() {
    if (document.visibilityState === "visible") run();
  }
  function resync() {
    nextAt = 0;
    run();
  }
  run();
  document.addEventListener("visibilitychange", onVisible);
  resyncs.add(resync);
  return () => {
    stopped = true;
    clearTimeout(retry);
    document.removeEventListener("visibilitychange", onVisible);
    resyncs.delete(resync);
  };
}

/** Opens a tapped Reminder's record. Returns a remover. */
export function openTappedReminders(open: (path: string) => void): () => void {
  if (!deviceRemindersAvailable()) return () => {};
  const handle = localNotifications().addListener("localNotificationActionPerformed", ({ notification }) => {
    const extra = notification.extra as { source?: unknown; url?: unknown } | undefined;
    const path = extra?.source === SOURCE ? safeReminderPath(extra.url) : null;
    if (path) open(path);
  });
  return () => {
    void handle.then((h) => h.remove());
  };
}
