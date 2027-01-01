import { Capacitor, registerPlugin } from "@capacitor/core";
import type { LocalNotificationSchema, LocalNotificationsPlugin } from "@capacitor/local-notifications";
import type { DeviceReminder } from "@/lib/notifications/deviceReminders";
import { NOTIFICATIONS_OFF } from "@/lib/notifications/reminderSummary";

// #375 — Reminders in the phone app. Its WebView (connected to this server)
// has no Web Push, so the app schedules the household's Reminders for the
// days ahead as local notifications, and replaces them each time it opens.
// Client-only. The standalone shell schedules its own (ios-shell/www/app.js);
// these are tracked separately, by the ids kept here and by their
// extra.source tag.

/** Which member turned this on, on this device. */
const USER_KEY = "hearth.deviceReminders.user";
/** The ids this page scheduled, so it cancels only its own. */
const IDS_KEY = "hearth.deviceReminders.ids";
const CHANNEL_ID = "hearth-reminders";
/** Tags every notification this page schedules, so a cancel can find them without storage. */
const SOURCE = "hearth-server";
/** Local time a Reminder shows on its day, as in the standalone shell. */
const REMINDER_HOUR = 9;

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
 * Whether the write stuck. A lost ids write is covered: a cancel or the next
 * sync also finds this page's Reminders by their tag (pendingOwnIds). A lost
 * "on" isn't, so scheduleDeviceReminders refuses without it.
 */
function write(key: string, value: string | null): boolean {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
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

/**
 * Only a path on this server opens from a notification. No whitespace: a URL
 * parser drops tabs and newlines, which would turn "/\t/host" into "//host".
 */
export function safeReminderPath(url: unknown): string | null {
  return typeof url === "string" && url.startsWith("/") && !url.startsWith("//") && !url.includes("\\") && !/\s/.test(url) ? url : null;
}

/** iOS keeps at most 64 pending local notifications per app; leave room. */
export const DEVICE_REMINDER_LIMIT = 60;

/**
 * The notifications to schedule: each Reminder at REMINDER_HOUR local time
 * on its day, dropping any whose time has already gone, then the soonest
 * DEVICE_REMINDER_LIMIT.
 */
export function notificationsFor(reminders: DeviceReminder[], now: Date): LocalNotificationSchema[] {
  return reminders
    .flatMap((r) => {
      const [y, m, d] = r.day.split("-").map(Number);
      const at = new Date(y, m - 1, d, REMINDER_HOUR, 0, 0);
      if (!(at.getTime() > now.getTime())) return [];
      return [{ r, at }];
    })
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, DEVICE_REMINDER_LIMIT)
    .map(({ r, at }) => ({
      id: notificationId(`server:${r.key}`),
      title: r.title,
      body: r.body,
      schedule: { at, allowWhileIdle: true },
      // The day matters, not the minute. An exact alarm needs a permission
      // Android asks for by opening its settings, on every sync until allowed.
      isExactNotification: false,
      channelId: CHANNEL_ID,
      extra: { source: SOURCE, url: r.url },
    }));
}

/**
 * Bumped whenever Reminders here are cancelled or turned off (sign-out,
 * another member, Turn off). A sync started before that doesn't schedule,
 * so a late answer can't put the previous member's Reminders back.
 */
let generation = 0;
/** Syncs started, and the newest one whose schedule finished. */
let started = 0;
let committed = 0;

/** Taken when a sync's fetch begins; scheduleDeviceReminders checks it once the fetch is back. */
export interface DeviceReminderSyncTicket {
  readonly generation: number;
  readonly seq: number;
}

export function startDeviceReminderSync(): DeviceReminderSyncTicket {
  return { generation, seq: ++started };
}

function superseded(ticket: DeviceReminderSyncTicket): boolean {
  // Cancelled since, or a sync started later has already scheduled newer data.
  return ticket.generation !== generation || ticket.seq < committed;
}

/**
 * Thrown when this phone's app storage can't remember that Reminders are on.
 * Without that, nothing would keep them current or turn them off for another
 * member, so what was scheduled is cancelled again.
 */
export class DeviceRemindersStorageUnavailable extends Error {
  constructor() {
    super("This phone's app storage isn't available, so Hearth can't keep reminders on it. Free some space or restart the app, then try again.");
  }
}

/** Thrown when a sync was overtaken by a cancel, a turn-off or a newer sync. */
export class DeviceRemindersSuperseded extends Error {
  constructor() {
    super("Reminders on this phone were changed while this update was running.");
  }
}

/** Thrown when the phone app drops a native call instead of answering it. */
export class DeviceAppNotAnswering extends Error {
  /** `answered` settles if the app answers after all, and never if it dropped the call. */
  constructor(readonly answered: Promise<unknown>) {
    super("The Hearth app on this phone didn't respond. Update the app or restart it, then try again.");
  }
}

/** How long the app has to answer a call that shows nothing to the person. */
export const NATIVE_ANSWER_MS = 5000;

/**
 * `call`'s answer, or DeviceAppNotAnswering once it has taken too long. #787:
 * Capacitor drops a call from a page it doesn't trust without settling its
 * promise. Every call made while holding the queue goes through this, or one
 * dropped call would hold every schedule and cancel behind it (#1096).
 */
async function inTime<T>(call: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeviceAppNotAnswering(call)), NATIVE_ANSWER_MS);
  });
  try {
    return await Promise.race([call, tooLong]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The notification permission, or null if the app can't say. Asked, with the
 * time limit, before anything that would wait on the app.
 */
function nativePermission(): Promise<string | null> {
  return inTime(
    localNotifications()
      .checkPermissions()
      .then(({ display }) => display, () => null),
  );
}

/**
 * Every native schedule and cancel runs one at a time, in the order asked,
 * so two of them never interleave: an id is never scheduled after the write
 * that would have tracked it, and a cancel always sees every id put there.
 */
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  // A call the app drops would otherwise hold up every one queued behind it.
  const turn = async () => {
    await nativePermission();
    return fn();
  };
  const run = queue.then(turn, turn);
  queue = run.catch(() => {});
  return run;
}

/**
 * The pending notifications this page scheduled, by their tag. Covers ids
 * that never made it into storage (blocked, cleared, a write that failed).
 * Empty if the plugin can't list them; the stored ids still go. Throws
 * DeviceAppNotAnswering if the app doesn't answer.
 */
async function pendingOwnIds(): Promise<number[]> {
  try {
    const { notifications } = await inTime(localNotifications().getPending());
    return notifications
      .filter((n) => (n.extra as { source?: unknown } | undefined)?.source === SOURCE)
      .map((n) => n.id);
  } catch (error) {
    if (error instanceof DeviceAppNotAnswering) throw error;
    return [];
  }
}

/** Syncs kept current here (keepDeviceRemindersCurrent), to be run again now. */
const resyncs = new Set<() => void>();

/**
 * A cancel or schedule that outlasted its time limit may land after a newer
 * sync and undo part of it: an old schedule puts old content back, an old
 * cancel takes its Reminders away. So if a sync has finished in between,
 * what's kept current here is synced again once the call lands.
 */
function resyncIfOvertaken<T>(call: Promise<T>): Promise<T> {
  return call.catch((error: unknown) => {
    if (error instanceof DeviceAppNotAnswering) {
      const before = committed;
      void error.answered.then(() => {
        if (committed !== before) resyncs.forEach((resync) => resync());
      }, () => {});
    }
    throw error;
  });
}

async function cancelIds(ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  await resyncIfOvertaken(inTime(localNotifications().cancel({ notifications: ids.map((id) => ({ id })) })));
}

/**
 * A schedule that outlasted its time limit may still land. By then a cancel
 * may have gone through (a sign-out, Turn off), and would have missed it. So
 * once it lands, whichever of its ids nothing tracks any more are cancelled.
 * The ones still tracked stay for the next sync or cancel. If nobody's are on
 * here (a first Turn on that ran out of time), none of them is wanted. If the
 * app is too slow for this too, it's tried again once the app answers.
 */
function cancelUntrackedOnceLanded(landed: Promise<unknown>, ids: number[]): void {
  const cleanUp = async (): Promise<void> => {
    try {
      await serial(async () => {
        const off = deviceRemindersUser() === null;
        const tracked = off ? [] : storedIds();
        await cancelIds(ids.filter((id) => !tracked.includes(id)));
        if (off) write(IDS_KEY, JSON.stringify(storedIds().filter((id) => !ids.includes(id))));
      });
    } catch (error) {
      if (error instanceof DeviceAppNotAnswering) {
        await error.answered.catch(() => {});
        return cleanUp();
      }
      // Still on the phone: tracked again, for the next cancel or sync to take.
      write(IDS_KEY, JSON.stringify([...new Set([...storedIds(), ...ids])]));
    }
  };
  void landed.then(cleanUp, () => {});
}

/**
 * Cancels what this page scheduled. "On" is kept, so the member's next visit
 * schedules again. If the app is too slow to answer this fails, but the cancel
 * is still made once it does answer, then `onLateCancel` runs: a sign-out must
 * not leave the last member's Reminders on the phone.
 */
export function cancelDeviceReminders(onLateCancel?: () => void): Promise<void> {
  // Bumped now, not when its turn comes: a sync scheduling ahead of it in
  // the queue sees it, and leaves its ids tracked for this cancel to take.
  generation++;
  if (!deviceRemindersAvailable()) return Promise.resolve();
  const cancel = (wanted = () => true) =>
    serial(async () => {
      if (!wanted()) return false;
      await cancelIds([...new Set([...storedIds(), ...(await pendingOwnIds())])]);
      // Only once they're gone: if the cancel fails, the ids stay for the next one.
      write(IDS_KEY, null);
      return true;
    });
  const asked = generation;
  const before = committed;
  const done = cancel().then(() => {});
  const lateCancel = async (error: unknown): Promise<void> => {
    if (!(error instanceof DeviceAppNotAnswering)) return;
    // Answered late with a failure counts too: the app is answering again.
    await error.answered.catch(() => {});
    try {
      // A later cancel makes its own; what a later sync scheduled is wanted.
      // Checked when its turn comes, so a sync ahead of it in the queue counts.
      if (await cancel(() => generation === asked && committed === before)) onLateCancel?.();
    } catch (again) {
      // Too slow again: once more when that answers.
      return lateCancel(again);
    }
  };
  done.catch(lateCancel).catch(() => {});
  return done;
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
  return noteNotificationsOff(await nativePermission());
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

/** Thrown when a sync finds notifications off for Hearth in the phone's Settings. */
export class DeviceNotificationsOff extends Error {
  constructor() {
    super(NOTIFICATIONS_OFF);
  }
}

/** Asks for notification permission. Whether it's granted. */
export async function allowDeviceNotifications(): Promise<boolean> {
  if ((await nativePermission()) === "granted") return true;
  // No time limit here: the person may take a while over the prompt.
  return (await localNotifications().requestPermissions()).display === "granted";
}

/**
 * Replaces this page's scheduled Reminders with `reminders`, for `userId`,
 * unless `ticket` (startDeviceReminderSync() when the fetch began) has been
 * superseded. The number scheduled.
 *
 * Failure-safe: a Reminder keeps its id from one sync to the next, and
 * scheduling an id again replaces it, so only the ones no longer wanted are
 * cancelled first, then the rest are scheduled over the old. If scheduling
 * fails, every Reminder still wanted stays as it was, and every id is kept
 * for the next cancel.
 */
export function scheduleDeviceReminders(
  userId: string,
  reminders: DeviceReminder[],
  ticket: DeviceReminderSyncTicket,
): Promise<number> {
  return serial(async () => {
    if (superseded(ticket)) throw new DeviceRemindersSuperseded();
    // Android would ask for the permission here, in the middle of anything.
    if (await checkNotificationsOff()) throw new DeviceNotificationsOff();
    const ln = localNotifications();
    await inTime(
      ln
        .createChannel({ id: CHANNEL_ID, name: "Hearth reminders", description: "Reminders before things come due.", importance: 4, visibility: 1 })
        .catch(() => {}),
    );
    const notifications = notificationsFor(reminders, new Date());
    const ids = notifications.map((n) => n.id);
    // Tagged ones too, in case an earlier ids write didn't stick.
    const previous = [...new Set([...storedIds(), ...(await pendingOwnIds())])];
    if (superseded(ticket)) throw new DeviceRemindersSuperseded();
    await cancelIds(previous.filter((id) => !ids.includes(id)));
    // Until the schedule is done, both sets count as this page's.
    write(IDS_KEY, JSON.stringify([...new Set([...previous, ...ids])]));
    if (notifications.length > 0) {
      await resyncIfOvertaken(inTime(ln.schedule({ notifications }))).catch((error: unknown) => {
        if (error instanceof DeviceAppNotAnswering) cancelUntrackedOnceLanded(error.answered, ids);
        throw error;
      });
    }
    // Cancelled while scheduling: that cancel is queued behind this and takes
    // every id tracked, these included.
    if (superseded(ticket)) throw new DeviceRemindersSuperseded();
    write(IDS_KEY, JSON.stringify(ids));
    if (!write(USER_KEY, userId) || deviceRemindersUser() !== userId) {
      await cancelIds(ids);
      throw new DeviceRemindersStorageUnavailable();
    }
    committed = ticket.seq;
    return notifications.length;
  });
}

/**
 * Turns device Reminders off here. "Off" is written first, so a background
 * sync can't start while the cancel waits its turn and switch them back on.
 * If the cancel fails they're put back "on", since they're still scheduled,
 * so Turn off is still offered.
 */
export async function turnOffDeviceReminders(): Promise<void> {
  const owner = deviceRemindersUser();
  write(USER_KEY, null);
  const cancelled = cancelDeviceReminders(() => {
    if (deviceRemindersUser() === owner) write(USER_KEY, null);
  });
  const asked = generation;
  try {
    await cancelled;
  } catch (error) {
    // Unless a newer cancel is on its way: then they won't still be scheduled.
    if (owner && asked === generation && deviceRemindersUser() === null) write(USER_KEY, owner);
    throw error;
  }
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
