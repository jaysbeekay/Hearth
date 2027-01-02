import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeviceReminder } from "@/lib/notifications/deviceReminders";

// #375 part 3b — scheduling on the phone, with the native plugin mocked:
// a failed schedule keeps what was there, and a sign-out while a sync is
// out wins over its late answer.

const plugin = {
  checkPermissions: vi.fn<() => Promise<{ display: string }>>(async () => ({ display: "granted" })),
  requestPermissions: vi.fn<() => Promise<{ display: string }>>(async () => ({ display: "granted" })),
  createChannel: vi.fn(async () => {}),
  schedule: vi.fn<(arg: unknown) => Promise<void>>(async () => {}),
  cancel: vi.fn<(arg: unknown) => Promise<void>>(async () => {}),
  getPending: vi.fn<() => Promise<{ notifications: { id: number; extra?: unknown }[] }>>(async () => ({ notifications: [] })),
};

let platform = "android";
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, isPluginAvailable: () => true, getPlatform: () => platform },
  registerPlugin: () => plugin,
}));

const fetchReminders = vi.fn<() => Promise<{ reminders: DeviceReminder[] } | { error: string; signedOut?: true }>>();
vi.mock("@/lib/actions/deviceReminders", () => ({ getDeviceReminders: () => fetchReminders() }));
vi.mock("@/components/PushDeviceToggle", () => ({ PushDeviceToggle: () => null }));

const native = await import("@/lib/nativeReminders");
const { syncDeviceReminders } = await import("@/components/DeviceReminderToggle");

const store = new Map<string, string>();
vi.stubGlobal("localStorage", {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
});

function reminder(key: string, daysAhead: number): DeviceReminder {
  const d = new Date();
  d.setDate(d.getDate() + daysAhead);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { key, day, title: key, body: "b", url: "/contracts/c1" };
}

const id = (key: string) => native.notificationId(`server:${key}`);
const scheduledIds = (call: number) =>
  (plugin.schedule.mock.calls[call][0] as { notifications: { id: number }[] }).notifications.map((n) => n.id);
/** The plugin's schedule and cancel calls, in order, as "schedule:<id>" / "cancel:<id>". */
const nativeLog: string[] = [];
const ofIds = (arg: unknown) => (arg as { notifications: { id: number }[] }).notifications.map((n) => n.id);
function deferred() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}
const cancelledIds = () =>
  plugin.cancel.mock.calls.flatMap(([arg]) => (arg as { notifications: { id: number }[] }).notifications.map((n) => n.id));

beforeEach(async () => {
  store.clear();
  nativeLog.length = 0;
  vi.clearAllMocks();
  plugin.schedule.mockImplementation(async (arg) => void nativeLog.push(...ofIds(arg).map((i) => `schedule:${i}`)));
  plugin.cancel.mockImplementation(async (arg) => void nativeLog.push(...ofIds(arg).map((i) => `cancel:${i}`)));
});

describe("scheduleDeviceReminders", () => {
  it("cancels only the Reminders no longer wanted, and schedules the rest over the old", async () => {
    await native.scheduleDeviceReminders("u1", [reminder("a", 2), reminder("b", 3)], native.startDeviceReminderSync());
    vi.clearAllMocks();

    const count = await native.scheduleDeviceReminders("u1", [reminder("b", 3), reminder("c", 4)], native.startDeviceReminderSync());
    expect(count).toBe(2);
    expect(cancelledIds()).toEqual([id("a")]);
    expect(scheduledIds(0)).toEqual([id("b"), id("c")]);
    expect(JSON.parse(store.get("hearth.deviceReminders.ids")!)).toEqual([id("b"), id("c")]);
    expect(native.deviceRemindersUser()).toBe("u1");
  });

  it("keeps what was scheduled when the native schedule fails, and can still cancel it all", async () => {
    await native.scheduleDeviceReminders("u1", [reminder("a", 2), reminder("b", 3)], native.startDeviceReminderSync());
    vi.clearAllMocks();
    plugin.schedule.mockRejectedValueOnce(new Error("permission revoked"));

    await expect(
      native.scheduleDeviceReminders("u1", [reminder("a", 2), reminder("b", 3), reminder("c", 4)], native.startDeviceReminderSync()),
    ).rejects.toThrow("permission revoked");
    // a and b are still wanted, so they were never cancelled.
    expect(plugin.cancel).not.toHaveBeenCalled();

    await native.cancelDeviceReminders();
    expect(cancelledIds().sort()).toEqual([id("a"), id("b"), id("c")].sort());
  });

  // #1194: without the channel Android shows nothing, so nothing counts as scheduled.
  it("fails, and keeps what was there, when Android can't make the channel", async () => {
    await native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync());
    vi.clearAllMocks();
    plugin.createChannel.mockRejectedValueOnce(new Error("no channel"));
    await expect(native.scheduleDeviceReminders("u1", [reminder("b", 3)], native.startDeviceReminderSync())).rejects.toThrow("no channel");
    expect(plugin.schedule).not.toHaveBeenCalled();
    expect(plugin.cancel).not.toHaveBeenCalled();
    expect(JSON.parse(store.get("hearth.deviceReminders.ids")!)).toEqual([id("a")]);
  });

  it("doesn't ask an iPhone for a channel, which it would refuse", async () => {
    platform = "ios";
    try {
      plugin.createChannel.mockRejectedValueOnce(new Error("not implemented"));
      expect(await native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync())).toBe(1);
      expect(plugin.createChannel).not.toHaveBeenCalled();
    } finally {
      platform = "android";
      plugin.createChannel.mockReset().mockImplementation(async () => {});
    }
  });

  it("doesn't schedule a sync that a sign-out overtook", async () => {
    store.set("hearth.deviceReminders.user", "u0");
    const startedAt = native.startDeviceReminderSync();
    await native.cancelDeviceReminders(); // signed out while the fetch was out
    await expect(native.scheduleDeviceReminders("u1", [reminder("a", 2)], startedAt)).rejects.toBeInstanceOf(
      native.DeviceRemindersSuperseded,
    );
    expect(plugin.schedule).not.toHaveBeenCalled();
    expect(native.deviceRemindersUser()).toBe("u0");
  });

  it("cancels a schedule that a sign-out interrupted, once it's done", async () => {
    const gate = deferred();
    plugin.schedule.mockImplementationOnce(async (arg) => {
      await gate.promise;
      nativeLog.push(...ofIds(arg).map((i) => `schedule:${i}`));
    });
    const pending = native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync());
    await vi.waitFor(() => expect(plugin.schedule).toHaveBeenCalled());

    const signOut = native.cancelDeviceReminders();
    gate.release();
    await expect(pending).rejects.toBeInstanceOf(native.DeviceRemindersSuperseded);
    await signOut;
    expect(nativeLog).toEqual([`schedule:${id("a")}`, `cancel:${id("a")}`]);
    expect(store.has("hearth.deviceReminders.ids")).toBe(false);
    expect(native.deviceRemindersUser()).toBeNull();
  });

  it("keeps a newer sync's Reminders when an older one's schedule was interrupted", async () => {
    const gate = deferred();
    plugin.schedule.mockImplementationOnce(async (arg) => {
      await gate.promise;
      nativeLog.push(...ofIds(arg).map((i) => `schedule:${i}`));
    });
    const first = native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync());
    await vi.waitFor(() => expect(plugin.schedule).toHaveBeenCalled());

    // Turn off, then Notify this phone again, while the first is still scheduling.
    const off = native.turnOffDeviceReminders();
    const again = native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync());
    gate.release();
    await expect(first).rejects.toBeInstanceOf(native.DeviceRemindersSuperseded);
    await off;
    expect(await again).toBe(1);

    expect(nativeLog.at(-1)).toBe(`schedule:${id("a")}`);
    expect(JSON.parse(store.get("hearth.deviceReminders.ids")!)).toEqual([id("a")]);
  });

  it("runs overlapping syncs one at a time, and keeps the one started last", async () => {
    const gate = deferred();
    plugin.schedule.mockImplementationOnce(async (arg) => {
      await gate.promise;
      nativeLog.push(...ofIds(arg).map((i) => `schedule:${i}`));
    });
    const older = native.startDeviceReminderSync();
    const newer = native.startDeviceReminderSync();
    // The newer fetch came back first.
    const second = native.scheduleDeviceReminders("u1", [reminder("b", 3)], newer);
    await vi.waitFor(() => expect(plugin.schedule).toHaveBeenCalledTimes(1));
    const first = native.scheduleDeviceReminders("u1", [reminder("a", 2)], older);
    await Promise.resolve();
    expect(plugin.schedule).toHaveBeenCalledTimes(1); // waits its turn

    gate.release();
    expect(await second).toBe(1);
    await expect(first).rejects.toBeInstanceOf(native.DeviceRemindersSuperseded);
    expect(nativeLog).toEqual([`schedule:${id("b")}`]);

    await native.cancelDeviceReminders();
    expect(cancelledIds()).toEqual([id("b")]);
  });

  it("tracks every id when two syncs schedule back to back", async () => {
    const one = native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync());
    const two = native.scheduleDeviceReminders("u1", [reminder("b", 3)], native.startDeviceReminderSync());
    await Promise.all([one, two]);
    await native.cancelDeviceReminders();
    // a was replaced by two's sync, b by the sign-out: nothing of theirs is left.
    expect(nativeLog).toEqual([`schedule:${id("a")}`, `cancel:${id("a")}`, `schedule:${id("b")}`, `cancel:${id("b")}`]);
  });

  it("keeps the ids for the next cancel when a cancel fails", async () => {
    await native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync());
    plugin.cancel.mockRejectedValueOnce(new Error("plugin gone"));
    await expect(native.turnOffDeviceReminders()).rejects.toThrow("plugin gone");
    expect(native.deviceRemindersUser()).toBe("u1"); // still scheduled, so still on
    await native.cancelDeviceReminders();
    expect(nativeLog.at(-1)).toBe(`cancel:${id("a")}`);
  });
});

describe("cancelDeviceReminders without storage", () => {
  it("still cancels this page's pending Reminders by their tag, and only those", async () => {
    plugin.getPending.mockResolvedValueOnce({
      notifications: [
        { id: 11, extra: { source: "hearth-server", url: "/contracts/c1" } },
        { id: 12, extra: { source: "standalone" } },
        { id: 13 },
      ],
    });
    // Nothing stored: the ids were never written, or storage was cleared.
    await native.cancelDeviceReminders();
    expect(cancelledIds()).toEqual([11]);
  });

  it("falls back to the stored ids when the plugin can't list pending ones", async () => {
    await native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync());
    vi.clearAllMocks();
    plugin.getPending.mockRejectedValueOnce(new Error("not implemented"));
    await native.cancelDeviceReminders();
    expect(cancelledIds()).toEqual([id("a")]);
  });
});

describe("scheduleDeviceReminders without storage", () => {
  afterEach(() => {
    store.set = Map.prototype.set;
  });

  it("cancels a tagged Reminder no longer wanted even though its id was never stored", async () => {
    plugin.getPending.mockResolvedValueOnce({
      notifications: [
        { id: id("old"), extra: { source: "hearth-server" } },
        { id: 12, extra: { source: "standalone" } },
      ],
    });
    await native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync());
    expect(nativeLog).toEqual([`cancel:${id("old")}`, `schedule:${id("a")}`]);
  });

  it("refuses, and cancels what it scheduled, when storage can't remember they're on", async () => {
    store.set = () => {
      throw new Error("QuotaExceededError");
    };
    await expect(
      native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync()),
    ).rejects.toBeInstanceOf(native.DeviceRemindersStorageUnavailable);
    expect(nativeLog).toEqual([`schedule:${id("a")}`, `cancel:${id("a")}`]);
    expect(native.deviceRemindersUser()).toBeNull();
  });

  it("shows the storage error from Notify this phone", async () => {
    store.set = () => {
      throw new Error("QuotaExceededError");
    };
    fetchReminders.mockResolvedValueOnce({ reminders: [reminder("a", 2)] });
    await expect(syncDeviceReminders("u1")).rejects.toThrow("app storage isn't available");
  });
});

// #787 — the phone app can drop a native call without answering it (Capacitor
// does for an origin it doesn't trust), so the promise never settles.
describe("when the phone app never answers", () => {
  const never = () => new Promise<never>(() => {});
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    plugin.checkPermissions.mockReset().mockImplementation(async () => ({ display: "granted" }));
    plugin.requestPermissions.mockReset().mockImplementation(async () => ({ display: "granted" }));
  });

  it("fails Notify this phone instead of waiting forever", async () => {
    plugin.checkPermissions.mockImplementation(never);
    const result = expect(native.allowDeviceNotifications()).rejects.toBeInstanceOf(native.DeviceAppNotAnswering);
    await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS);
    await result;
    expect(plugin.requestPermissions).not.toHaveBeenCalled();
  });

  it("waits as long as it takes for the person to answer the permission prompt", async () => {
    plugin.checkPermissions.mockResolvedValue({ display: "prompt" });
    let answer!: (value: { display: string }) => void;
    plugin.requestPermissions.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    const allowed = native.allowDeviceNotifications();
    await vi.advanceTimersByTimeAsync(10 * native.NATIVE_ANSWER_MS);
    answer({ display: "granted" });
    expect(await allowed).toBe(true);
  });

  it("fails a cancel, and lets the next one through once the app answers", async () => {
    store.set("hearth.deviceReminders.ids", JSON.stringify([7]));
    plugin.checkPermissions.mockImplementationOnce(never);
    const first = expect(native.cancelDeviceReminders()).rejects.toBeInstanceOf(native.DeviceAppNotAnswering);
    const second = native.cancelDeviceReminders();
    await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS);
    await first;
    await second;
    expect(cancelledIds()).toEqual([7]);
  });

  // #1096: the check inside the queue had no time limit, so a call dropped
  // there held every schedule and cancel behind it.
  it("fails a sync whose second permission check is dropped, and lets a cancel through after it", async () => {
    store.set("hearth.deviceReminders.ids", JSON.stringify([7]));
    plugin.checkPermissions.mockImplementationOnce(async () => ({ display: "granted" })).mockImplementationOnce(never);
    const sync = expect(
      native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync()),
    ).rejects.toBeInstanceOf(native.DeviceAppNotAnswering);
    await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS);
    await sync;
    expect(plugin.schedule).not.toHaveBeenCalled();

    await native.cancelDeviceReminders();
    expect(cancelledIds()).toEqual([7]);
  });

  // #1096: and so did everything else a sync or cancel asks the app while it holds the queue.
  it.each([
    ["createChannel", () => plugin.createChannel.mockImplementationOnce(never)],
    ["getPending", () => plugin.getPending.mockImplementationOnce(never)],
    ["cancel", () => plugin.cancel.mockImplementationOnce(never)],
    ["schedule", () => plugin.schedule.mockImplementationOnce(never)],
  ])("fails a sync whose %s call is dropped, and lets a cancel through after it", async (_call, drop) => {
    store.set("hearth.deviceReminders.ids", JSON.stringify([7]));
    drop();
    const sync = expect(
      native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync()),
    ).rejects.toBeInstanceOf(native.DeviceAppNotAnswering);
    await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS);
    await sync;
    expect(native.deviceRemindersUser()).toBeNull();

    await native.cancelDeviceReminders();
    expect(nativeLog).toContain("cancel:7");
    expect(store.has("hearth.deviceReminders.ids")).toBe(false);
  });

  it.each([
    ["getPending", () => plugin.getPending.mockImplementationOnce(never)],
    ["cancel", () => plugin.cancel.mockImplementationOnce(never)],
  ])("fails a cancel whose %s call is dropped, keeps its ids, and lets the next one through", async (_call, drop) => {
    store.set("hearth.deviceReminders.ids", JSON.stringify([7]));
    drop();
    const first = expect(native.cancelDeviceReminders()).rejects.toBeInstanceOf(native.DeviceAppNotAnswering);
    await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS);
    await first;
    expect(nativeLog).toEqual([]);
    expect(JSON.parse(store.get("hearth.deviceReminders.ids")!)).toEqual([7]);

    await native.cancelDeviceReminders();
    expect(nativeLog).toEqual(["cancel:7"]);
  });

  it.each([
    ["getPending", () => plugin.getPending],
    ["cancel", () => plugin.cancel],
  ])("still cancels on sign-out when %s fails after its time limit", async (_call, mock) => {
    store.set("hearth.deviceReminders.ids", JSON.stringify([7]));
    let fail!: () => void;
    mock().mockImplementationOnce(() => new Promise<never>((_, reject) => (fail = () => reject(new Error("late")))));
    const onLateCancel = vi.fn();
    native.cancelDeviceReminders(onLateCancel).catch(() => {});
    await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS + 1000);
    expect(nativeLog).toEqual([]);
    fail();
    await vi.advanceTimersByTimeAsync(0);
    expect(nativeLog).toEqual(["cancel:7"]);
    expect(store.has("hearth.deviceReminders.ids")).toBe(false);
    expect(onLateCancel).toHaveBeenCalledTimes(1);
  });

  describe("a schedule that lands after its time limit", () => {
    /** A sync as u1 whose schedule runs out of time. Returns what makes it land. */
    async function outOfTime(): Promise<() => void> {
      const landing = deferred();
      plugin.schedule.mockImplementationOnce(async (arg) => {
        await landing.promise;
        nativeLog.push(...ofIds(arg).map((i) => `schedule:${i}`));
      });
      const sync = expect(
        native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync()),
      ).rejects.toBeInstanceOf(native.DeviceAppNotAnswering);
      await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS);
      await sync;
      return landing.release;
    }

    it("is cancelled again if a sign-out went through in between", async () => {
      store.set("hearth.deviceReminders.user", "u1");
      const land = await outOfTime();
      await native.cancelDeviceReminders();
      land();
      await vi.advanceTimersByTimeAsync(0);
      expect(nativeLog).toEqual([`cancel:${id("a")}`, `schedule:${id("a")}`, `cancel:${id("a")}`]);
    });

    it("stays, still tracked for the next cancel, if they're on and nothing cancelled since", async () => {
      store.set("hearth.deviceReminders.user", "u1");
      const land = await outOfTime();
      land();
      await vi.advanceTimersByTimeAsync(0);
      expect(nativeLog).toEqual([`schedule:${id("a")}`]);
      expect(JSON.parse(store.get("hearth.deviceReminders.ids")!)).toEqual([id("a")]);
    });

    it("is cancelled if it was a first Turn on, which never got as far as on", async () => {
      const land = await outOfTime();
      expect(native.deviceRemindersUser()).toBeNull();
      land();
      await vi.advanceTimersByTimeAsync(0);
      expect(nativeLog).toEqual([`schedule:${id("a")}`, `cancel:${id("a")}`]);
      expect(JSON.parse(store.get("hearth.deviceReminders.ids")!)).toEqual([]);
    });

    it.each([
      ["permission check", () => plugin.checkPermissions],
      ["cancel", () => plugin.cancel],
    ])("is cancelled once the app answers, if the clean-up's %s ran out of time", async (_call, mock) => {
      store.set("hearth.deviceReminders.user", "u1");
      const land = await outOfTime();
      await native.cancelDeviceReminders();
      let answer!: () => void;
      mock().mockImplementationOnce(() => new Promise<never>((resolve) => (answer = () => resolve({ display: "granted" } as never))));
      land();
      await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS + 1000);
      expect(nativeLog.at(-1)).toBe(`schedule:${id("a")}`);
      answer();
      await vi.advanceTimersByTimeAsync(0);
      expect(nativeLog.at(-1)).toBe(`cancel:${id("a")}`);
    });

    it("is tracked again, for the next cancel to take, if cancelling it fails", async () => {
      store.set("hearth.deviceReminders.user", "u1");
      const land = await outOfTime();
      await native.cancelDeviceReminders();
      plugin.cancel.mockRejectedValueOnce(new Error("busy"));
      land();
      await vi.advanceTimersByTimeAsync(0);
      expect(JSON.parse(store.get("hearth.deviceReminders.ids")!)).toEqual([id("a")]);

      nativeLog.length = 0;
      await native.cancelDeviceReminders();
      expect(nativeLog).toEqual([`cancel:${id("a")}`]);
    });
  });

  it("leaves the last answer standing, with nothing unhandled, when the watcher's check is dropped", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    plugin.checkPermissions.mockImplementation(never);
    const stop = native.watchDeviceNotifications(() => {});
    await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS);
    await vi.advanceTimersByTimeAsync(0);
    stop();
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
    expect(native.deviceNotificationsOff()).toBe(false);
  });

  it("still takes the watcher's answer when it comes after the time limit", async () => {
    let answer!: (value: { display: string }) => void;
    plugin.checkPermissions.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const changed = vi.fn();
    const stop = native.watchDeviceNotifications(changed);
    await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS + 1000);
    expect(native.deviceNotificationsOff()).toBe(false);
    answer({ display: "denied" });
    await vi.advanceTimersByTimeAsync(0);
    stop();
    expect(native.deviceNotificationsOff()).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  describe("but does in the end", () => {
    let answer!: () => void;
    beforeEach(() => {
      store.set("hearth.deviceReminders.ids", JSON.stringify([7]));
      plugin.checkPermissions.mockImplementationOnce(
        () => new Promise((resolve) => (answer = () => resolve({ display: "granted" }))),
      );
    });
    const oneSecondTooLate = async () => {
      await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS + 1000);
      answer();
      await vi.advanceTimersByTimeAsync(0);
    };

    it("still takes the last member's Reminders away on sign-out", async () => {
      native.cancelDeviceReminders().catch(() => {});
      await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS);
      expect(cancelledIds()).toEqual([]);
      await oneSecondTooLate();
      expect(cancelledIds()).toEqual([7]);
      expect(store.has("hearth.deviceReminders.ids")).toBe(false);
    });

    it("keeps trying when the cancel made after the late answer runs out of time too", async () => {
      let listed!: () => void;
      plugin.getPending.mockImplementationOnce(() => new Promise((resolve) => (listed = () => resolve({ notifications: [] }))));
      const onLateCancel = vi.fn();
      native.cancelDeviceReminders(onLateCancel).catch(() => {});
      await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS);
      await oneSecondTooLate();
      await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS + 1000);
      expect(cancelledIds()).toEqual([]);
      listed();
      await vi.advanceTimersByTimeAsync(0);
      expect(cancelledIds()).toEqual([7]);
      expect(store.has("hearth.deviceReminders.ids")).toBe(false);
      expect(onLateCancel).toHaveBeenCalledTimes(1);
    });

    it("still turns off another member's on sign-in", async () => {
      store.set("hearth.deviceReminders.user", "alice");
      expect(native.claimDeviceReminders("bob")).toBe(false);
      await oneSecondTooLate();
      expect(cancelledIds()).toEqual([7]);
      expect(native.deviceRemindersUser()).toBeNull();
    });

    it("stays off for the other member when the page asks again before the answer", async () => {
      store.set("hearth.deviceReminders.user", "alice");
      native.claimDeviceReminders("bob");
      native.claimDeviceReminders("bob");
      await oneSecondTooLate();
      expect(cancelledIds()).toEqual([7]);
      expect(native.deviceRemindersUser()).toBeNull();
    });

    it("leaves Reminders scheduled since then alone", async () => {
      native.cancelDeviceReminders().catch(() => {});
      await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS);
      // Still being scheduled when the late answer comes.
      const scheduling = deferred();
      plugin.schedule.mockImplementationOnce(() => scheduling.promise);
      const sync = native.scheduleDeviceReminders("bob", [reminder("new", 3)], native.startDeviceReminderSync());
      // The answer is a second late; the schedule is still inside its own time limit.
      await vi.advanceTimersByTimeAsync(1000);
      answer();
      await vi.advanceTimersByTimeAsync(0);
      scheduling.release();
      await sync;
      await vi.advanceTimersByTimeAsync(0);
      expect(cancelledIds()).not.toContain(id("new"));
      expect(native.deviceRemindersUser()).toBe("bob");
    });
  });

  it("still cancels when the permission check itself fails", async () => {
    store.set("hearth.deviceReminders.ids", JSON.stringify([7]));
    plugin.checkPermissions.mockRejectedValueOnce(new Error("no permission state"));
    await native.cancelDeviceReminders();
    expect(cancelledIds()).toEqual([7]);
  });
});

describe("claimDeviceReminders", () => {
  it("keeps the same member's Reminders, and cancels nothing", async () => {
    store.set("hearth.deviceReminders.user", "u1");
    expect(native.claimDeviceReminders("u1")).toBe(true);
    await native.cancelDeviceReminders().catch(() => {}); // flush the queue
    expect(plugin.getPending).toHaveBeenCalledTimes(1); // only the flush's
  });

  it("turns off another member's", async () => {
    await native.scheduleDeviceReminders("u0", [reminder("a", 2)], native.startDeviceReminderSync());
    expect(native.claimDeviceReminders("u1")).toBe(false);
    await vi.waitFor(() => expect(cancelledIds()).toEqual([id("a")]));
    expect(native.deviceRemindersUser()).toBeNull();
  });

  it("cancels tagged Reminders that nothing remembers, on another member's sign-in", async () => {
    // Scheduled for u0, then storage was cleared: no owner, no ids.
    plugin.getPending.mockResolvedValueOnce({
      notifications: [
        { id: 11, extra: { source: "hearth-server" } },
        { id: 12, extra: { source: "standalone" } },
      ],
    });
    expect(native.claimDeviceReminders("u1")).toBe(false);
    await vi.waitFor(() => expect(cancelledIds()).toEqual([11]));
  });
});

describe("syncDeviceReminders", () => {
  it("loses to a sign-out that happens while its fetch is out", async () => {
    const gate = deferred();
    fetchReminders.mockImplementationOnce(async () => {
      await gate.promise;
      return { reminders: [reminder("a", 2)] };
    });
    const pending = syncDeviceReminders("u1");
    await native.cancelDeviceReminders();
    gate.release();
    await expect(pending).rejects.toBeInstanceOf(native.DeviceRemindersSuperseded);
    expect(plugin.schedule).not.toHaveBeenCalled();
  });

  it("keeps what's scheduled when the server fails for another reason", async () => {
    fetchReminders.mockResolvedValueOnce({ reminders: [reminder("a", 2)] });
    await syncDeviceReminders("u1");
    fetchReminders.mockResolvedValueOnce({ error: "Something went wrong." });
    expect(await syncDeviceReminders("u1")).toEqual({ error: "Something went wrong." });
    expect(plugin.cancel).not.toHaveBeenCalled();
    expect(native.deviceRemindersUser()).toBe("u1");
  });

  it("cancels what's scheduled when the server says nobody is signed in, keeping them on", async () => {
    fetchReminders.mockResolvedValueOnce({ reminders: [reminder("a", 2)] });
    await syncDeviceReminders("u1");
    fetchReminders.mockResolvedValueOnce({ error: "You're signed out.", signedOut: true });
    expect(await syncDeviceReminders("u1")).toEqual({ error: "You're signed out." });
    expect(cancelledIds()).toContain(id("a"));
    // The same member's next sign-in schedules them again.
    expect(native.deviceRemindersUser()).toBe("u1");
  });
});

describe("keepDeviceRemindersCurrent", () => {
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: "visible",
    addEventListener: (_: string, fn: () => void) => void listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => void listeners.delete(fn),
  };
  vi.stubGlobal("document", doc);
  const MIN = 60 * 1000;

  beforeEach(() => {
    vi.useFakeTimers();
    listeners.clear();
    store.set("hearth.deviceReminders.user", "u1");
  });
  afterEach(() => vi.useRealTimers());

  it("retries a failed sync after a minute, then two, and goes back to a minute after a success", async () => {
    const sync = vi
      .fn<() => Promise<{ error?: string } | null>>()
      .mockResolvedValueOnce({ error: "offline" })
      .mockRejectedValueOnce(new Error("permission revoked"))
      .mockResolvedValueOnce({ success: "ok" } as { error?: string })
      .mockResolvedValue({ error: "offline" });
    const stop = native.keepDeviceRemindersCurrent("u1", sync);
    await vi.advanceTimersByTimeAsync(0);
    expect(sync).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(MIN - 1);
    expect(sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sync).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(2 * MIN - 1);
    expect(sync).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(sync).toHaveBeenCalledTimes(3); // succeeds

    // A failure an hour later retries after a minute again.
    await vi.advanceTimersByTimeAsync(native.RESYNC_MS);
    listeners.forEach((fn) => fn());
    expect(sync).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(MIN);
    expect(sync).toHaveBeenCalledTimes(5);
    stop();
  });

  it("keeps Reminders turned on mid-session current, without waiting for a restart", async () => {
    // App opened with nothing on here: the claim fails, but the keeper is set
    // up anyway (DeviceReminderSync) and does nothing until they're on.
    store.delete("hearth.deviceReminders.user");
    expect(native.claimDeviceReminders("u1")).toBe(false);
    const sync = vi.fn(async () => null);
    const stop = native.keepDeviceRemindersCurrent("u1", sync);
    await vi.advanceTimersByTimeAsync(0);
    listeners.forEach((fn) => fn());
    expect(sync).not.toHaveBeenCalled();

    // "Notify this phone" schedules once and marks them on for u1...
    await native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync());
    // ...and the next return to the app syncs them.
    listeners.forEach((fn) => fn());
    expect(sync).toHaveBeenCalledTimes(1);
    stop();
  });

  it("syncs again when the app comes back into view, at most hourly", async () => {
    const sync = vi.fn(async () => null);
    const stop = native.keepDeviceRemindersCurrent("u1", sync);
    await vi.advanceTimersByTimeAsync(0);
    listeners.forEach((fn) => fn());
    expect(sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(native.RESYNC_MS);
    listeners.forEach((fn) => fn());
    expect(sync).toHaveBeenCalledTimes(2);
    stop();
    expect(listeners.size).toBe(0);
  });

  it("doesn't retry a sync that a cancel or newer sync overtook, but syncs on the next view", async () => {
    const sync = vi.fn(async () => {
      throw new native.DeviceRemindersSuperseded();
    });
    const stop = native.keepDeviceRemindersCurrent("u1", sync);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(sync).toHaveBeenCalledTimes(1);
    listeners.forEach((fn) => fn());
    expect(sync).toHaveBeenCalledTimes(2);
    stop();
  });

  it("doesn't sync on every return to the app while backing off", async () => {
    const sync = vi.fn(async () => ({ error: "offline" }));
    const stop = native.keepDeviceRemindersCurrent("u1", sync);
    await vi.advanceTimersByTimeAsync(MIN - 1);
    listeners.forEach((fn) => fn());
    listeners.forEach((fn) => fn());
    expect(sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(sync).toHaveBeenCalledTimes(2);
    stop();
  });

  it("can't switch them back on with a retry that fires while Turn off waits its turn", async () => {
    fetchReminders.mockResolvedValueOnce({ error: "offline" }).mockResolvedValue({ reminders: [reminder("a", 2)] });
    const stop = native.keepDeviceRemindersCurrent("u1", () => syncDeviceReminders("u1"));
    await vi.advanceTimersByTimeAsync(MIN - 1000); // failed: retry in a minute, a second from now

    // An earlier schedule is still going, so Turn off's cancel waits behind it.
    const gate = deferred();
    plugin.schedule.mockImplementationOnce(async () => gate.promise);
    const earlier = native.scheduleDeviceReminders("u1", [reminder("b", 3)], native.startDeviceReminderSync());
    await vi.waitFor(() => expect(plugin.schedule).toHaveBeenCalled());
    const off = native.turnOffDeviceReminders();
    await vi.advanceTimersByTimeAsync(1000); // the retry fires now
    gate.release();
    await expect(earlier).rejects.toBeInstanceOf(native.DeviceRemindersSuperseded);
    await off;
    await vi.advanceTimersByTimeAsync(native.RESYNC_MS);

    expect(fetchReminders).toHaveBeenCalledTimes(1);
    expect(plugin.schedule).toHaveBeenCalledTimes(1);
    expect(native.deviceRemindersUser()).toBeNull();
    stop();
  });

  // A call that ran out of time can land after a newer sync, and undo part of
  // it: an old schedule puts old content back, an old cancel takes Reminders away.
  it.each([
    ["schedule", () => plugin.schedule],
    ["cancel", () => plugin.cancel],
  ])("syncs again when a %s that ran out of time lands after a newer sync", async (_call, mock) => {
    store.set("hearth.deviceReminders.ids", JSON.stringify([7]));
    fetchReminders.mockResolvedValue({ reminders: [reminder("a", 2)] });
    const landing = deferred();
    mock().mockImplementationOnce(() => landing.promise);
    const stop = native.keepDeviceRemindersCurrent("u1", () => syncDeviceReminders("u1"));
    await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS); // ran out of time: retry in a minute
    await vi.advanceTimersByTimeAsync(MIN); // the newer sync
    expect(fetchReminders).toHaveBeenCalledTimes(2);
    expect(native.deviceRemindersUser()).toBe("u1");

    landing.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchReminders).toHaveBeenCalledTimes(3);
    expect(scheduledIds(plugin.schedule.mock.calls.length - 1)).toEqual([id("a")]);
    stop();
  });

  it("doesn't sync again when a call that ran out of time lands with no newer sync since", async () => {
    fetchReminders.mockResolvedValue({ reminders: [reminder("a", 2)] });
    const landing = deferred();
    plugin.schedule.mockImplementationOnce(() => landing.promise);
    const stop = native.keepDeviceRemindersCurrent("u1", () => syncDeviceReminders("u1"));
    await vi.advanceTimersByTimeAsync(native.NATIVE_ANSWER_MS);
    landing.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchReminders).toHaveBeenCalledTimes(1);
    stop();
  });

  it("stops retrying once stopped, or once turned off here", async () => {
    const sync = vi.fn(async () => ({ error: "offline" }));
    const stop = native.keepDeviceRemindersCurrent("u1", sync);
    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(native.RESYNC_MS);
    expect(sync).toHaveBeenCalledTimes(1);

    const stop2 = native.keepDeviceRemindersCurrent("u1", sync);
    await vi.advanceTimersByTimeAsync(0);
    store.delete("hearth.deviceReminders.user");
    await vi.advanceTimersByTimeAsync(native.RESYNC_MS);
    expect(sync).toHaveBeenCalledTimes(2);
    stop2();
  });
});

// #898 — turned off for Hearth in the phone's own Settings, after they were on.
describe("notifications turned off in the phone's Settings", () => {
  const listeners = new Set<() => void>();
  const returnToApp = async () => {
    listeners.forEach((fn) => fn());
    await vi.advanceTimersByTimeAsync(0);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    listeners.clear();
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: (_: string, fn: () => void) => void listeners.add(fn),
      removeEventListener: (_: string, fn: () => void) => void listeners.delete(fn),
    });
    plugin.checkPermissions.mockResolvedValue({ display: "granted" });
  });
  afterEach(() => vi.useRealTimers());

  it("is noticed when the app opens and each time it comes back", async () => {
    const changed = vi.fn();
    const stop = native.watchDeviceNotifications(changed);
    await vi.advanceTimersByTimeAsync(0);
    expect(native.deviceNotificationsOff()).toBe(false);

    // Android answers "prompt" for a permission taken away in Settings.
    for (const display of ["denied", "prompt", "prompt-with-rationale"]) {
      plugin.checkPermissions.mockResolvedValue({ display });
      await returnToApp();
      expect(native.deviceNotificationsOff(), display).toBe(true);
    }
    plugin.checkPermissions.mockResolvedValue({ display: "granted" });
    await returnToApp();
    expect(native.deviceNotificationsOff()).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);
    stop();
    expect(listeners.size).toBe(0);
  });

  it("isn't claimed when the phone can't say", async () => {
    const stop = native.watchDeviceNotifications(() => {});
    plugin.checkPermissions.mockRejectedValueOnce(new Error("not implemented"));
    await returnToApp();
    expect(native.deviceNotificationsOff()).toBe(false);
    plugin.checkPermissions.mockResolvedValueOnce({ display: "" });
    await returnToApp();
    expect(native.deviceNotificationsOff()).toBe(false);

    // Nor does it bring back "on" once the phone said they're off.
    plugin.checkPermissions.mockResolvedValueOnce({ display: "prompt" });
    await returnToApp();
    plugin.checkPermissions.mockRejectedValueOnce(new Error("no answer"));
    await returnToApp();
    expect(native.deviceNotificationsOff()).toBe(true);
    await returnToApp();
    expect(native.deviceNotificationsOff()).toBe(false);
    stop();
  });

  it("leaves what's scheduled alone, and syncs on the first return after they're back on", async () => {
    await native.scheduleDeviceReminders("u1", [reminder("a", 2)], native.startDeviceReminderSync());
    vi.clearAllMocks();
    fetchReminders.mockResolvedValue({ reminders: [reminder("b", 3)] });
    plugin.checkPermissions.mockResolvedValue({ display: "denied" });
    const stop = native.keepDeviceRemindersCurrent("u1", () => syncDeviceReminders("u1"));
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    // Scheduling would make Android ask for the permission, out of nowhere.
    expect(plugin.schedule).not.toHaveBeenCalled();
    expect(plugin.cancel).not.toHaveBeenCalled();
    expect(fetchReminders).toHaveBeenCalledTimes(1);

    plugin.checkPermissions.mockResolvedValue({ display: "granted" });
    await returnToApp();
    expect(scheduledIds(0)).toEqual([id("b")]);
    stop();
  });
});

describe("notificationsFor", () => {
  it("keeps the soonest 60 after dropping times gone by", () => {
    const now = new Date(2026, 11, 17, 10, 0, 0);
    const today = { key: "today", day: "2026-12-17", title: "t", body: "b", url: "/" };
    const ahead = Array.from({ length: 70 }, (_, i) => {
      const d = new Date(2026, 11, 18 + i);
      const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      return { key: `k${i}`, day, title: "t", body: "b", url: "/" };
    });
    // In any order: the soonest are kept, not the first sent.
    const out = native.notificationsFor([...ahead].reverse().concat(today), now);
    expect(out).toHaveLength(native.DEVICE_REMINDER_LIMIT);
    expect(out[0].id).toBe(id("k0"));
  });
});
