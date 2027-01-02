import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalNotificationSchema } from "@capacitor/local-notifications";
import {
  createPhoneReminders,
  DeviceAppNotAnswering,
  DeviceRemindersStorageUnavailable,
  DeviceRemindersSuperseded,
  NATIVE_ANSWER_MS,
  type PhoneReminder,
  type PhoneReminderOptions,
} from "@/lib/phoneReminders";

// #1205: one scheduler, run here with each mode's settings against a phone that
// holds what it is given. What connected mode adds is in device-reminders-native.test.ts.

/** A phone. `fail` and `drop` name the calls it refuses or never answers. */
function fakePhone(platform: "android" | "ios") {
  const held = new Map<number, LocalNotificationSchema>();
  const channels = new Set<string>();
  const fail = new Set<string>();
  const drop = new Set<string>();
  /** How long a schedule or cancel takes for each Reminder in it. */
  const slow = { ms: 0 };
  const answer = async <T>(call: string, result: () => T, count = 0): Promise<T> => {
    if (drop.has(call)) return new Promise<never>(() => {});
    if (slow.ms * count > 0) await new Promise((resolve) => setTimeout(resolve, slow.ms * count));
    if (fail.has(call)) throw new Error(`no ${call}`);
    if (platform === "ios" && call.endsWith("Channel")) throw new Error("not implemented");
    return result();
  };
  const plugin = {
    checkPermissions: () => answer("checkPermissions", () => ({ display: "granted" as const })),
    createChannel: ({ id }: { id: string }) => answer("createChannel", () => void channels.add(id)),
    deleteChannel: ({ id }: { id: string }) => answer("deleteChannel", () => void channels.delete(id)),
    schedule: ({ notifications }: { notifications: LocalNotificationSchema[] }) =>
      answer("schedule", () => {
        notifications.forEach((n) => held.set(n.id, n));
        return { notifications: [] };
      }, notifications.length),
    cancel: ({ notifications }: { notifications: { id: number }[] }) => answer("cancel", () => notifications.forEach((n) => void held.delete(n.id)), notifications.length),
    getPending: () => answer("getPending", () => ({ notifications: [...held.values()] })),
  };
  return { held, channels, fail, drop, slow, platform, plugin: () => plugin };
}

const reminder = (id: number, day: string): PhoneReminder => ({ id, day, title: `t${id}`, body: "b", extra: { recordId: `r${id}` } });
const ids = (phone: ReturnType<typeof fakePhone>) => [...phone.held.keys()].sort((a, b) => a - b);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 31, 8, 59));
});
afterEach(() => void vi.useRealTimers());

describe.each([
  // localStorage answers at once; Preferences, on the phone, doesn't.
  { mode: "connected", source: "hearth-server", owner: "u1", limit: 60, platform: "ios" as const, stored: <T>(value: T): T | Promise<T> => value },
  { mode: "standalone", source: "hearth-standalone", owner: "true", limit: 400, platform: "android" as const, stored: <T>(value: T): T | Promise<T> => Promise.resolve(value) },
])("the scheduler in $mode mode", ({ source, owner, limit, platform, stored }) => {
  let phone: ReturnType<typeof fakePhone>;
  let list: number[];
  let turnedOn: string | null;
  let storageFails: boolean;
  const scheduler = (overrides: Partial<PhoneReminderOptions> = {}) =>
    createPhoneReminders({
      plugin: phone.plugin,
      platform: () => phone.platform,
      source,
      limit: () => limit,
      ids: { read: () => stored([...list]), write: (next) => stored(void (list = next ?? [])) },
      on: { read: () => turnedOn, write: (next) => stored(void (storageFails || (turnedOn = next))) },
      ...overrides,
    });

  beforeEach(() => {
    phone = fakePhone(platform);
    list = [];
    turnedOn = null;
    storageFails = false;
  });

  it("sets each at 9 in the morning on its day, across the year's end, allowed while idle and never exact", async () => {
    expect(await scheduler().replace([reminder(1, "2026-12-31"), reminder(2, "2027-01-01"), reminder(3, "2026-12-30")], owner)).toBe(2);
    expect(ids(phone)).toEqual([1, 2]);
    expect(phone.held.get(2)).toMatchObject({
      schedule: { at: new Date(2027, 0, 1, 9), allowWhileIdle: true },
      isExactNotification: false,
      channelId: "hearth-reminders",
      extra: { source, recordId: "r2" },
    });
    expect([list, turnedOn]).toEqual([[1, 2], owner]);

    // At 9 itself today's has gone, so it isn't set again.
    vi.setSystemTime(new Date(2026, 11, 31, 9, 0));
    expect(await scheduler().replace([reminder(1, "2026-12-31"), reminder(2, "2027-01-01")], owner)).toBe(1);
  });

  it("keeps the soonest the phone holds, and adds the rest as they pass", async () => {
    const many = Array.from({ length: limit + 5 }, (_, i) => {
      const day = new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10);
      return reminder(i + 1, day);
    });
    expect(await scheduler().replace(async () => [...many].reverse(), owner)).toBe(limit);
    expect(ids(phone)).toEqual(many.slice(0, limit).map((r) => r.id));

    vi.setSystemTime(new Date(2027, 0, 5, 12));
    await scheduler().replace(many, owner);
    expect(ids(phone)).toEqual(many.slice(5).map((r) => r.id));
  });

  it("lists its own on the phone, with when each shows", async () => {
    await scheduler().replace([reminder(1, "2027-01-02")], owner);
    phone.held.set(9, { ...phone.held.get(1)!, id: 9, extra: { source: "other" } });
    expect(await scheduler().pending()).toEqual([{ id: 1, at: new Date(2027, 0, 2, 9).getTime() }]);
  });

  it("puts back Reminders the phone lost while the list survived", async () => {
    await scheduler().replace([reminder(1, "2027-01-02")], owner);
    phone.held.clear();
    expect(await scheduler().pending()).toEqual([]);
    await scheduler().replace([reminder(1, "2027-01-02")], owner);
    expect(ids(phone)).toEqual([1]);
  });

  it("cancels what the list lost by its tag, and leaves the other mode's alone", async () => {
    await scheduler().replace([reminder(1, "2027-01-02")], owner);
    phone.held.set(9, { ...phone.held.get(1)!, id: 9, extra: { source: "other" } });
    list = [];
    await scheduler().cancel();
    expect(ids(phone)).toEqual([9]);
    expect(turnedOn).toBe(owner); // for the next time this mode is used
  });

  it("keeps what was there when the phone refuses to schedule", async () => {
    await scheduler().replace([reminder(1, "2027-01-02")], owner);
    phone.fail.add("schedule");
    await expect(scheduler().replace([reminder(1, "2027-01-02"), reminder(2, "2027-01-03")], owner)).rejects.toThrow("no schedule");
    expect(ids(phone)).toEqual([1]);
  });

  it("still sets the wanted ones when an old one can't be cancelled, and cancels it next time", async () => {
    const own = scheduler();
    await own.replace([reminder(1, "2027-01-02")], owner);
    phone.fail.add("cancel");
    expect(await own.replace([reminder(2, "2027-01-03")], owner)).toBe(1);
    expect(list).toEqual([2, 1]);
    phone.fail.clear();
    await own.replace([reminder(2, "2027-01-03")], owner);
    expect(ids(phone)).toEqual([2]);
  });

  it.each(["createChannel", "getPending", "schedule"].filter((call) => platform === "android" || call !== "createChannel"))(
    "gives up when the phone never answers %s, and lets the next update through",
    async (call) => {
      const own = scheduler();
      phone.drop.add(call);
      const update = expect(own.replace([reminder(1, "2027-01-02")], owner)).rejects.toBeInstanceOf(DeviceAppNotAnswering);
      await vi.advanceTimersByTimeAsync(NATIVE_ANSWER_MS);
      await update;
      expect(turnedOn).toBeNull();
      phone.drop.clear();
      expect(await own.replace([reminder(1, "2027-01-02")], owner)).toBe(1);
    },
  );

  // 400 took an Android 16 emulator 4.1 s to set, and a slower phone takes longer.
  describe("with as many as the phone holds", () => {
    const full = Array.from({ length: limit }, (_, i) => reminder(i + 1, new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10)));

    it("gives a slow phone the time to set them and to cancel them", async () => {
      const own = scheduler();
      phone.slow.ms = 50;
      const update = own.replace(full, owner);
      await vi.advanceTimersByTimeAsync(limit * 50);
      expect(await update).toBe(limit);
      const off = own.turnOff();
      await vi.advanceTimersByTimeAsync(limit * 50);
      await off;
      expect([ids(phone), turnedOn]).toEqual([[], null]);
    });

    it.each(["checkPermissions", "schedule"])("still gives up when the phone never answers %s", async (call) => {
      const own = scheduler();
      phone.drop.add(call);
      const update = expect(own.replace(full, owner)).rejects.toBeInstanceOf(DeviceAppNotAnswering);
      // A dropped call is found by the permission check first, within the usual limit.
      await vi.advanceTimersByTimeAsync(call === "schedule" ? limit * 100 : NATIVE_ANSWER_MS);
      await update;
      expect(turnedOn).toBeNull();
    });
  });

  it("doesn't set an update that a cancel overtook while its list was being read", async () => {
    const own = scheduler();
    let ready!: () => void;
    const reading = new Promise<void>((resolve) => (ready = resolve));
    const update = expect(
      own.replace(async () => {
        await reading;
        return [reminder(1, "2027-01-02")];
      }, owner),
    ).rejects.toBeInstanceOf(DeviceRemindersSuperseded);
    await vi.advanceTimersByTimeAsync(0);
    const off = own.turnOff();
    ready();
    await update;
    await off;
    expect([ids(phone), turnedOn]).toEqual([[], null]);
  });

  it("stays on when Turn off can't cancel them", async () => {
    const own = scheduler();
    await own.replace([reminder(1, "2027-01-02")], owner);
    phone.fail.add("cancel");
    await expect(own.turnOff()).rejects.toThrow("no cancel");
    expect([turnedOn, list]).toEqual([owner, [1]]);
  });

  it("takes them off again when it can't remember they're on", async () => {
    storageFails = true;
    await expect(scheduler().replace([reminder(1, "2027-01-02")], owner)).rejects.toBeInstanceOf(DeviceRemindersStorageUnavailable);
    expect(ids(phone)).toEqual([]);
  });

  // #1187: the app's own page removes the other mode's, whose list it can't read.
  it("cancels by the tag alone when it has no list, and fails if the phone can't say", async () => {
    await scheduler().replace([reminder(1, "2027-01-02")], owner);
    const other = createPhoneReminders({ plugin: phone.plugin, platform: () => phone.platform, source });
    phone.fail.add("getPending");
    await expect(other.cancel()).rejects.toThrow("couldn't list its reminders");
    expect(ids(phone)).toEqual([1]);
    phone.fail.clear();
    await other.cancel();
    expect(ids(phone)).toEqual([]);
  });
});

describe("removeChannel", () => {
  const schedulerOn = (phone: ReturnType<typeof fakePhone>) => createPhoneReminders({ plugin: phone.plugin, platform: () => phone.platform, source: "s" });

  it("removes an old version's entry from Android's settings, and says if it can't", async () => {
    const phone = fakePhone("android");
    phone.channels.add("old").add("hearth-reminders");
    phone.fail.add("deleteChannel");
    await expect(schedulerOn(phone).removeChannel("old")).rejects.toThrow("no deleteChannel");
    phone.fail.clear();
    await schedulerOn(phone).removeChannel("old");
    expect([...phone.channels]).toEqual(["hearth-reminders"]);
  });

  it("asks nothing of an iPhone, which has no channels", async () => {
    await expect(schedulerOn(fakePhone("ios")).removeChannel("old")).resolves.toBeUndefined();
  });
});
