// Generated from src/lib by `npm run build:shell-rules`. Do not edit.
// The scheduler it holds is listed in ios-shell/reminders.ts (ADR 0010).
globalThis.HearthReminders = (() => {
// src/lib/phoneReminders.ts
var PHONE_REMINDER_LIMIT = 60;
var CHANNEL = { id: "hearth-reminders", name: "Hearth reminders", description: "Reminders before things come due.", importance: 4, visibility: 1 };
var REMINDER_HOUR = 9;
var NOTIFICATIONS_OFF = "Notifications are off for Hearth. Turn them on in the phone's Settings.";
var NATIVE_ANSWER_MS = 5e3;
var answerMsFor = (count) => Math.max(NATIVE_ANSWER_MS, count * 100);
var DeviceRemindersStorageUnavailable = class extends Error {
  constructor() {
    super("This phone's app storage isn't available, so Hearth can't keep reminders on it. Free some space or restart the app, then try again.");
  }
};
var DeviceRemindersSuperseded = class extends Error {
  constructor() {
    super("Reminders on this phone were changed while this update was running.");
  }
};
var DeviceNotificationsOff = class extends Error {
  constructor() {
    super(NOTIFICATIONS_OFF);
  }
};
var DeviceAppNotAnswering = class extends Error {
  /** `answered` settles if the app answers after all, and never if it dropped the call. */
  constructor(answered) {
    super("The Hearth app on this phone didn't respond. Update the app or restart it, then try again.");
    this.answered = answered;
  }
  answered;
};
function inTime(call, ms = NATIVE_ANSWER_MS) {
  let timer;
  const tooLong = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new DeviceAppNotAnswering(call)), ms);
  });
  return Promise.race([call, tooLong]).finally(() => clearTimeout(timer));
}
function phoneNotifications(reminders, source, limit, now) {
  return reminders.map((reminder) => {
    const [y, m, d] = reminder.day.split("-").map(Number);
    return { reminder, at: new Date(y, m - 1, d, REMINDER_HOUR, 0, 0) };
  }).filter(({ at }) => at.getTime() > now.getTime()).sort((a, b) => a.at.getTime() - b.at.getTime()).slice(0, limit).map(({ reminder: { id, title, body, extra }, at }) => ({
    id,
    title,
    body,
    schedule: { at, allowWhileIdle: true },
    // The day matters, not the minute. An exact alarm needs a permission
    // Android asks for by opening its settings, on every sync until allowed.
    isExactNotification: false,
    channelId: CHANNEL.id,
    // Android lists a schedule's date as text that can't always be read back.
    extra: { ...extra, source, at: at.getTime() }
  }));
}
function createPhoneReminders({
  plugin,
  platform,
  source,
  limit = () => PHONE_REMINDER_LIMIT,
  ids: list,
  on = { read: () => null, write: () => {
  } },
  notificationsOff = (display) => display !== null && display !== "granted",
  onOvertaken = () => {
  }
}) {
  const hasChannels = () => platform() === "android";
  let generation = 0;
  let started = 0;
  let committed = 0;
  function start() {
    return { generation, seq: ++started };
  }
  function superseded(ticket) {
    return ticket.generation !== generation || ticket.seq < committed;
  }
  function permission() {
    return inTime(
      plugin().checkPermissions().then(({ display }) => display, () => null)
    );
  }
  let queue = Promise.resolve();
  function serial(fn) {
    const turn = async () => {
      await permission();
      return fn();
    };
    const run = queue.then(turn, turn);
    queue = run.catch(() => {
    });
    return run;
  }
  async function pending() {
    try {
      const { notifications } = await inTime(plugin().getPending());
      return notifications.map(({ id, extra }) => ({ id, extra })).filter(({ extra }) => extra?.source === source).map(({ id, extra }) => ({ id, at: extra?.at }));
    } catch (error) {
      if (error instanceof DeviceAppNotAnswering) throw error;
      return null;
    }
  }
  async function knownIds() {
    const tagged = await pending();
    if (!tagged && !list) throw new Error("This phone couldn't list its reminders, so they may still be set.");
    return [.../* @__PURE__ */ new Set([...await list?.read() ?? [], ...(tagged ?? []).map(({ id }) => id)])];
  }
  function watchOvertaken(call) {
    return call.catch((error) => {
      if (error instanceof DeviceAppNotAnswering) {
        const before = committed;
        void error.answered.then(() => {
          if (committed !== before) onOvertaken();
        }, () => {
        });
      }
      throw error;
    });
  }
  async function cancelIds(ids) {
    if (ids.length === 0) return;
    await watchOvertaken(inTime(plugin().cancel({ notifications: ids.map((id) => ({ id })) }), answerMsFor(ids.length)));
  }
  function cancelUntrackedOnceLanded(landed, ids) {
    const cleanUp = async () => {
      try {
        await serial(async () => {
          const off = on.read() === null;
          const listed = await list?.read() ?? [];
          await cancelIds(off ? ids : ids.filter((id) => !listed.includes(id)));
          if (off) await list?.write(listed.filter((id) => !ids.includes(id)));
        });
      } catch (error) {
        if (error instanceof DeviceAppNotAnswering) {
          await error.answered.catch(() => {
          });
          return cleanUp();
        }
        await list?.write([.../* @__PURE__ */ new Set([...await list.read() ?? [], ...ids])]);
      }
    };
    void landed.then(cleanUp, () => {
    });
  }
  function cancel(onLateCancel) {
    generation++;
    const take = (wanted = () => true) => serial(async () => {
      if (!wanted()) return false;
      await cancelIds(await knownIds());
      await list?.write(null);
      return true;
    });
    const asked = generation;
    const before = committed;
    const done = take().then(() => {
    });
    const lateCancel = async (error) => {
      if (!(error instanceof DeviceAppNotAnswering)) return;
      await error.answered.catch(() => {
      });
      try {
        if (await take(() => generation === asked && committed === before)) onLateCancel?.();
      } catch (again) {
        return lateCancel(again);
      }
    };
    done.catch(lateCancel).catch(() => {
    });
    return done;
  }
  function replace(reminders, owner, ticket = start()) {
    return serial(async () => {
      if (superseded(ticket)) throw new DeviceRemindersSuperseded();
      if (notificationsOff(await permission())) throw new DeviceNotificationsOff();
      const notifications = phoneNotifications(typeof reminders === "function" ? await reminders() : reminders, source, limit(), /* @__PURE__ */ new Date());
      if (hasChannels()) await inTime(plugin().createChannel(CHANNEL));
      const ids = notifications.map((n) => n.id);
      const previous = await knownIds();
      if (superseded(ticket)) throw new DeviceRemindersSuperseded();
      const unwanted = previous.filter((id) => !ids.includes(id));
      let left = [];
      await cancelIds(unwanted).catch((error) => {
        if (error instanceof DeviceAppNotAnswering) throw error;
        left = unwanted;
      });
      await list?.write([.../* @__PURE__ */ new Set([...previous, ...ids])]);
      if (notifications.length > 0) {
        await watchOvertaken(inTime(plugin().schedule({ notifications }), answerMsFor(notifications.length))).catch((error) => {
          if (error instanceof DeviceAppNotAnswering) cancelUntrackedOnceLanded(error.answered, ids);
          throw error;
        });
      }
      await list?.write([...ids, ...left]);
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
  async function turnOff() {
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
      if (owner && asked === generation && on.read() === null) await on.write(owner);
      throw error;
    }
  }
  function removeChannel(id) {
    return serial(async () => {
      if (hasChannels()) await inTime(plugin().deleteChannel({ id }));
    });
  }
  return { start, permission, pending, replace, cancel, turnOff, removeChannel };
}
return {
  DeviceNotificationsOff,
  DeviceRemindersSuperseded,
  NOTIFICATIONS_OFF,
  PHONE_REMINDER_LIMIT,
  createPhoneReminders,
  phoneNotifications
};
})();
