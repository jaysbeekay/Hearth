import type { LocalNotificationSchema, LocalNotificationsPlugin } from "@capacitor/local-notifications";

// #1205: sets, replaces and cancels the Reminders on a phone, in both modes.
// Connected mode uses it through nativeReminders.ts. Standalone mode gets its
// own copy, generated into ios-shell/www/reminders.js (ADR 0010). Each mode
// passes in its tag, the plugin and where it keeps its list, so this file
// knows nothing of records, screens or storage.

/** One Reminder to put on the phone. Keeping its id from one update to the next replaces it. */
export interface PhoneReminder {
  id: number;
  /** The local day it shows, as "2026-12-31". */
  day: string;
  title: string;
  body: string;
  /** What a tap needs to open the record. */
  extra: Record<string, unknown>;
}

export interface PhoneReminderOptions {
  plugin: () => Pick<LocalNotificationsPlugin, "checkPermissions" | "createChannel" | "deleteChannel" | "schedule" | "cancel" | "getPending">;
  platform: () => string;
  /** The mode's tag (`extra.source`), which finds its Reminders even if the list is lost. */
  source: string;
  /** The most the phone holds at once. */
  limit?: () => number;
  /**
   * The ids this mode put on the phone. A lost write is covered by the tag, so
   * these never throw. Without a list, a cancel goes by the tag alone: that is
   * how one mode removes the other's Reminders (#1187).
   */
  ids?: { read: () => number[] | Promise<number[]>; write: (ids: number[] | null) => void | Promise<void> };
  /**
   * Who turned Reminders on here, or null. `read` must show a write as soon as
   * it is made, and show null if it couldn't be saved.
   */
  on?: { read: () => string | null; write: (owner: string | null) => void | Promise<void> };
  /** Whether notifications are off, given the phone's answer (null: it couldn't say). */
  notificationsOff?: (display: string | null) => boolean;
  /** A call that ran out of time has landed after a newer update, and may have undone part of it. */
  onOvertaken?: () => void;
}

/** iOS keeps at most 64 pending local notifications per app; leave room. */
export const PHONE_REMINDER_LIMIT = 60;

/** The one channel, in both modes. Older servers' pages use it too. */
const CHANNEL = { id: "hearth-reminders", name: "Hearth reminders", description: "Reminders before things come due.", importance: 4, visibility: 1 } as const;

/** Local time a Reminder shows on its day. */
const REMINDER_HOUR = 9;

/** #898: what to do when the phone's Settings have notifications off. */
export const NOTIFICATIONS_OFF = "Notifications are off for Hearth. Turn them on in the phone's Settings.";

/** How long the app has to answer a call that shows nothing to the person. */
export const NATIVE_ANSWER_MS = 5000;

/**
 * How long it has to set or cancel `count` Reminders. An Android 16 emulator
 * took 4.1 s to set 400, so a slow phone needs far more than the usual limit. A
 * dropped call is still found soon: each turn asks for the permission first.
 */
const answerMsFor = (count: number) => Math.max(NATIVE_ANSWER_MS, count * 100);

/** Taken when an update begins; checked once its Reminders are ready. */
export interface PhoneReminderTicket {
  readonly generation: number;
  readonly seq: number;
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

/** Thrown when an update was overtaken by a cancel, a turn-off or a newer update. */
export class DeviceRemindersSuperseded extends Error {
  constructor() {
    super("Reminders on this phone were changed while this update was running.");
  }
}

/** Thrown when an update finds notifications off for Hearth in the phone's Settings. */
export class DeviceNotificationsOff extends Error {
  constructor() {
    super(NOTIFICATIONS_OFF);
  }
}

/** Thrown when the phone app drops a native call instead of answering it. */
export class DeviceAppNotAnswering extends Error {
  /** `answered` settles if the app answers after all, and never if it dropped the call. */
  constructor(readonly answered: Promise<unknown>) {
    super("The Hearth app on this phone didn't respond. Update the app or restart it, then try again.");
  }
}

/**
 * `call`'s answer, or DeviceAppNotAnswering once it has taken too long. #787:
 * Capacitor drops a call from a page it doesn't trust without settling its
 * promise. Every call made while holding the queue goes through this, or one
 * dropped call would hold every schedule and cancel behind it (#1096).
 */
function inTime<T>(call: Promise<T>, ms = NATIVE_ANSWER_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLong = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new DeviceAppNotAnswering(call)), ms);
  });
  return Promise.race([call, tooLong]).finally(() => clearTimeout(timer));
}

/**
 * The notifications to schedule: each Reminder at REMINDER_HOUR local time on
 * its day, dropping any whose time has already gone, then the soonest `limit`.
 */
export function phoneNotifications(reminders: PhoneReminder[], source: string, limit: number, now: Date): LocalNotificationSchema[] {
  return reminders
    .map((reminder) => {
      const [y, m, d] = reminder.day.split("-").map(Number);
      return { reminder, at: new Date(y, m - 1, d, REMINDER_HOUR, 0, 0) };
    })
    .filter(({ at }) => at.getTime() > now.getTime())
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, limit)
    .map(({ reminder: { id, title, body, extra }, at }) => ({
      id,
      title,
      body,
      schedule: { at, allowWhileIdle: true },
      // The day matters, not the minute. An exact alarm needs a permission
      // Android asks for by opening its settings, on every sync until allowed.
      isExactNotification: false,
      channelId: CHANNEL.id,
      // Android lists a schedule's date as text that can't always be read back.
      extra: { ...extra, source, at: at.getTime() },
    }));
}

export function createPhoneReminders({
  plugin,
  platform,
  source,
  limit = () => PHONE_REMINDER_LIMIT,
  ids: list,
  on = { read: () => null, write: () => {} },
  notificationsOff = (display) => display !== null && display !== "granted",
  onOvertaken = () => {},
}: PhoneReminderOptions) {
  /** iOS has no channels, and refuses every call about them. */
  const hasChannels = () => platform() === "android";

  /**
   * Bumped whenever Reminders here are cancelled or turned off. An update
   * started before that doesn't schedule, so a late answer can't put them back.
   */
  let generation = 0;
  /** Updates started, and the newest one whose schedule finished. */
  let started = 0;
  let committed = 0;

  function start(): PhoneReminderTicket {
    return { generation, seq: ++started };
  }

  function superseded(ticket: PhoneReminderTicket): boolean {
    // Cancelled since, or an update started later has already scheduled newer data.
    return ticket.generation !== generation || ticket.seq < committed;
  }

  /** The notification permission, or null if the app can't say. */
  function permission(): Promise<string | null> {
    return inTime(
      plugin()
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
      await permission();
      return fn();
    };
    const run = queue.then(turn, turn);
    queue = run.catch(() => {});
    return run;
  }

  /**
   * The Reminders on the phone with this mode's tag, or null if the phone can't
   * list them. `at` is when each shows: Android also lists the ones that have.
   */
  async function pending(): Promise<{ id: number; at?: number }[] | null> {
    try {
      const { notifications } = await inTime(plugin().getPending());
      return notifications
        .map(({ id, extra }) => ({ id, extra: extra as { source?: unknown; at?: number } | undefined }))
        .filter(({ extra }) => extra?.source === source)
        .map(({ id, extra }) => ({ id, at: extra?.at }));
    } catch (error) {
      if (error instanceof DeviceAppNotAnswering) throw error;
      return null;
    }
  }

  /** Every id that may be this mode's: the list's, and any the list lost. */
  async function knownIds(): Promise<number[]> {
    const tagged = await pending();
    if (!tagged && !list) throw new Error("This phone couldn't list its reminders, so they may still be set.");
    return [...new Set([...((await list?.read()) ?? []), ...(tagged ?? []).map(({ id }) => id)])];
  }

  /**
   * A cancel or schedule that outlasted its time limit may land after a newer
   * update and undo part of it: an old schedule puts old content back, an old
   * cancel takes its Reminders away. Says so once the call lands.
   */
  function watchOvertaken<T>(call: Promise<T>): Promise<T> {
    return call.catch((error: unknown) => {
      if (error instanceof DeviceAppNotAnswering) {
        const before = committed;
        void error.answered.then(() => {
          if (committed !== before) onOvertaken();
        }, () => {});
      }
      throw error;
    });
  }

  async function cancelIds(ids: number[]): Promise<void> {
    if (ids.length === 0) return;
    await watchOvertaken(inTime(plugin().cancel({ notifications: ids.map((id) => ({ id })) }), answerMsFor(ids.length)));
  }

  /**
   * A schedule that outlasted its time limit may still land. By then a cancel
   * may have gone through (a sign-out, Turn off), and would have missed it. So
   * once it lands, whichever of its ids nothing tracks any more are cancelled.
   * The ones still tracked stay for the next update or cancel. If they're off
   * here (a first Turn on that ran out of time), none of them is wanted. If the
   * app is too slow for this too, it's tried again once the app answers.
   */
  function cancelUntrackedOnceLanded(landed: Promise<unknown>, ids: number[]): void {
    const cleanUp = async (): Promise<void> => {
      try {
        await serial(async () => {
          const off = on.read() === null;
          const listed = (await list?.read()) ?? [];
          await cancelIds(off ? ids : ids.filter((id) => !listed.includes(id)));
          if (off) await list?.write(listed.filter((id) => !ids.includes(id)));
        });
      } catch (error) {
        if (error instanceof DeviceAppNotAnswering) {
          await error.answered.catch(() => {});
          return cleanUp();
        }
        // Still on the phone: tracked again, for the next cancel or update to take.
        await list?.write([...new Set([...((await list.read()) ?? []), ...ids])]);
      }
    };
    void landed.then(cleanUp, () => {});
  }

  /**
   * Cancels this mode's Reminders, by the list and the tag. "On" is kept, so
   * the next update schedules them again. If the app is too slow to answer this
   * fails, but the cancel is still made once it does answer, then
   * `onLateCancel` runs: a sign-out must not leave the last member's Reminders
   * on the phone.
   */
  function cancel(onLateCancel?: () => void): Promise<void> {
    // Bumped now, not when its turn comes: an update scheduling ahead of it in
    // the queue sees it, and leaves its ids tracked for this cancel to take.
    generation++;
    const take = (wanted = () => true) =>
      serial(async () => {
        if (!wanted()) return false;
        await cancelIds(await knownIds());
        // Only once they're gone: if the cancel fails, the ids stay for the next one.
        await list?.write(null);
        return true;
      });
    const asked = generation;
    const before = committed;
    const done = take().then(() => {});
    const lateCancel = async (error: unknown): Promise<void> => {
      if (!(error instanceof DeviceAppNotAnswering)) return;
      // Answered late with a failure counts too: the app is answering again.
      await error.answered.catch(() => {});
      try {
        // A later cancel makes its own; what a later update scheduled is wanted.
        // Checked when its turn comes, so an update ahead of it in the queue counts.
        if (await take(() => generation === asked && committed === before)) onLateCancel?.();
      } catch (again) {
        // Too slow again: once more when that answers.
        return lateCancel(again);
      }
    };
    done.catch(lateCancel).catch(() => {});
    return done;
  }

  /**
   * Replaces this mode's Reminders on the phone with `reminders`, for `owner`,
   * unless `ticket` has been superseded. The number scheduled. A function is
   * called when the update's turn comes, so it reads what was saved meanwhile.
   *
   * Failure-safe: a Reminder keeps its id from one update to the next, and
   * scheduling an id again replaces it, so only the ones no longer wanted are
   * cancelled first, then the rest are scheduled over the old. If scheduling
   * fails, every Reminder still wanted stays as it was, and every id is kept
   * for the next cancel.
   */
  function replace(
    reminders: PhoneReminder[] | (() => Promise<PhoneReminder[]>),
    owner: string,
    ticket: PhoneReminderTicket = start(),
  ): Promise<number> {
    return serial(async () => {
      if (superseded(ticket)) throw new DeviceRemindersSuperseded();
      // Android would ask for the permission here, in the middle of anything.
      if (notificationsOff(await permission())) throw new DeviceNotificationsOff();
      const notifications = phoneNotifications(typeof reminders === "function" ? await reminders() : reminders, source, limit(), new Date());
      // Without its channel Android shows nothing, so a failure here is one (#1194).
      if (hasChannels()) await inTime(plugin().createChannel(CHANNEL));
      const ids = notifications.map((n) => n.id);
      const previous = await knownIds();
      if (superseded(ticket)) throw new DeviceRemindersSuperseded();
      const unwanted = previous.filter((id) => !ids.includes(id));
      // Ones the phone refuses to cancel stay listed for the next update (#1101).
      let left: number[] = [];
      await cancelIds(unwanted).catch((error: unknown) => {
        if (error instanceof DeviceAppNotAnswering) throw error;
        left = unwanted;
      });
      // Until the schedule is done, both sets count as this mode's.
      await list?.write([...new Set([...previous, ...ids])]);
      if (notifications.length > 0) {
        await watchOvertaken(inTime(plugin().schedule({ notifications }), answerMsFor(notifications.length))).catch((error: unknown) => {
          if (error instanceof DeviceAppNotAnswering) cancelUntrackedOnceLanded(error.answered, ids);
          throw error;
        });
      }
      await list?.write([...ids, ...left]);
      // Cancelled while scheduling: that cancel is queued behind this and takes
      // every id tracked, these included.
      if (superseded(ticket)) throw new DeviceRemindersSuperseded();
      if (on.read() !== owner) {
        await on.write(owner);
        if (superseded(ticket)) throw new DeviceRemindersSuperseded();
        if (on.read() !== owner) {
          await cancelIds(ids);
          throw new DeviceRemindersStorageUnavailable();
        }
      }
      committed = ticket.seq;
      return notifications.length;
    });
  }

  /**
   * Turns Reminders off here. "Off" is written first, so a background update
   * can't start while the cancel waits its turn and switch them back on. If the
   * cancel fails they're put back "on", since they're still scheduled, so Turn
   * off is still offered.
   */
  async function turnOff(): Promise<void> {
    const owner = on.read();
    const written = on.write(null);
    const cancelled = cancel(() => {
      if (on.read() === owner) void on.write(null);
    });
    const asked = generation;
    try {
      await cancelled;
      await written;
    } catch (error) {
      await written;
      // Unless a newer cancel is on its way: then they won't still be scheduled.
      if (owner && asked === generation && on.read() === null) await on.write(owner);
      throw error;
    }
  }

  /**
   * Removes a channel an older version made. Android builds each notification,
   * channel included, when it is scheduled, so replace or cancel them first:
   * one still set on a removed channel shows nothing.
   */
  function removeChannel(id: string): Promise<void> {
    return serial(async () => {
      if (hasChannels()) await inTime(plugin().deleteChannel({ id }));
    });
  }

  return { start, permission, pending, replace, cancel, turnOff, removeChannel };
}
