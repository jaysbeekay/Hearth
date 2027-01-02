import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HearthPushPlugin, NativePushDeps, NativePushState } from "@/lib/nativePush";

// #1082 — the phone app as a push device: turning it on and off, keeping the
// server's row current, and what happens when the server or the app refuses.

const capacitor = { native: true, plugin: true, platform: "ios" };
vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => capacitor.native,
    isPluginAvailable: (name: string) => (name === "HearthPush" ? capacitor.plugin : true),
    getPlatform: () => capacitor.platform,
  },
  registerPlugin: () => ({}),
}));

const push = await import("@/lib/nativePush");

const KEYS = { p256dh: "p".repeat(87), auth: "a".repeat(22) };
const ENDPOINT = "https://push.example/push/ios/aa11";

function setup(state: NativePushState = {}) {
  let current = { ...state };
  const tapped: ((tap: { url?: unknown }) => void)[] = [];
  const plugin = {
    register: vi.fn(async ({ userId }: { userId: string }) => {
      current = { endpoint: ENDPOINT, keys: KEYS, userId };
      return { endpoint: ENDPOINT, keys: KEYS };
    }),
    current: vi.fn(async () => current),
    unregister: vi.fn(async () => {
      current = {};
    }),
    addListener: vi.fn(async (_event: "reminderTapped", listener: (tap: { url?: unknown }) => void) => {
      tapped.push(listener);
      return { remove: vi.fn(async () => {}) };
    }),
  } satisfies HearthPushPlugin;
  const deps = {
    plugin,
    save: vi.fn(async (): Promise<{ error?: string; success?: string } | null> => ({ success: "saved" })),
    refresh: vi.fn(async () => ({ registered: true })),
    remove: vi.fn(async (): Promise<{ error?: string; success?: string } | null> => ({ success: "removed" })),
    turnOffLocal: vi.fn(async () => {}),
  } satisfies NativePushDeps;
  return { plugin, deps, tapped };
}

beforeEach(() => {
  Object.assign(capacitor, { native: true, plugin: true, platform: "ios" });
});

describe("nativePushAvailable", () => {
  it("is true only in a phone app that has the push plugin", () => {
    expect(push.nativePushAvailable()).toBe(true);
    capacitor.plugin = false;
    expect(push.nativePushAvailable()).toBe(false);
    Object.assign(capacitor, { plugin: true, native: false });
    expect(push.nativePushAvailable()).toBe(false);
  });
});

describe("turnOnNativePush", () => {
  it("saves the phone as the member's push device and cancels the Reminders scheduled on it", async () => {
    const { plugin, deps } = setup();
    const result = await push.turnOnNativePush("u1", deps);
    expect(result?.success).toContain("even when Hearth is closed");
    expect(plugin.register).toHaveBeenCalledWith({ userId: "u1" });
    expect(deps.save).toHaveBeenCalledWith({ endpoint: ENDPOINT, keys: KEYS, deviceLabel: "Hearth app on iPhone or iPad" });
    expect(deps.turnOffLocal).toHaveBeenCalledTimes(1);
    expect(plugin.unregister).not.toHaveBeenCalled();
  });

  it("names an Android phone as one", async () => {
    capacitor.platform = "android";
    const { deps } = setup();
    await push.turnOnNativePush("u1", deps);
    expect(deps.save).toHaveBeenCalledWith(expect.objectContaining({ deviceLabel: "Hearth app on Android" }));
  });

  it("unregisters the phone again when the server refuses it, and keeps the phone's own Reminders", async () => {
    const { plugin, deps } = setup();
    deps.save.mockResolvedValueOnce({ error: "You're signed out. Sign in again to change push reminders." });
    const result = await push.turnOnNativePush("u1", deps);
    expect(result?.error).toContain("signed out");
    expect(plugin.unregister).toHaveBeenCalledTimes(1);
    expect(deps.turnOffLocal).not.toHaveBeenCalled();
  });

  it.each([
    ["an address that isn't https", { endpoint: "http://push.example/push/ios/aa11", keys: KEYS }],
    ["no keys", { endpoint: ENDPOINT }],
    ["no address", { keys: KEYS }],
  ])("refuses a registration with %s, without telling the server", async (_name, made) => {
    const { plugin, deps } = setup();
    plugin.register.mockResolvedValueOnce(made as never);
    const result = await push.turnOnNativePush("u1", deps);
    expect(result?.error).toContain("invalid push registration");
    expect(deps.save).not.toHaveBeenCalled();
    expect(plugin.unregister).toHaveBeenCalledTimes(1);
  });

  it("fails when notifications aren't allowed, leaving everything as it was", async () => {
    const { plugin, deps } = setup();
    plugin.register.mockRejectedValueOnce(new Error("Notifications are off for Hearth."));
    await expect(push.turnOnNativePush("u1", deps)).rejects.toThrow("Notifications are off for Hearth.");
    expect(deps.save).not.toHaveBeenCalled();
    expect(deps.turnOffLocal).not.toHaveBeenCalled();
  });

  it("fails when the app doesn't answer, before a registration that has no time limit", async () => {
    vi.useFakeTimers();
    try {
      const { plugin, deps } = setup();
      plugin.current.mockReturnValueOnce(new Promise(() => {}));
      const failed = expect(push.turnOnNativePush("u1", deps)).rejects.toThrow("didn't respond");
      await vi.advanceTimersByTimeAsync(push.NATIVE_PUSH_ANSWER_MS);
      await failed;
      expect(plugin.register).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("still reports push as on when the phone's own Reminders can't be cancelled", async () => {
    const { deps } = setup();
    deps.turnOffLocal.mockRejectedValueOnce(new Error("no answer"));
    expect((await push.turnOnNativePush("u1", deps))?.success).toBeTruthy();
  });

  it("has the server drop the same member's old address, but never another member's", async () => {
    const mine = setup({ endpoint: "https://push.example/push/ios/old", keys: KEYS, userId: "u1" });
    await push.turnOnNativePush("u1", mine.deps);
    expect(mine.deps.save).toHaveBeenCalledWith(expect.objectContaining({ previousEndpoint: "https://push.example/push/ios/old" }));

    const theirs = setup({ endpoint: "https://push.example/push/ios/old", keys: KEYS, userId: "u2" });
    await push.turnOnNativePush("u1", theirs.deps);
    expect(theirs.deps.save.mock.calls[0]).toEqual([{ endpoint: ENDPOINT, keys: KEYS, deviceLabel: "Hearth app on iPhone or iPad" }]);
  });
});

describe("checkNativePush", () => {
  it("is off when the phone has nothing registered", async () => {
    const { deps } = setup();
    expect(await push.checkNativePush("u1", deps)).toBe("off");
    expect(deps.refresh).not.toHaveBeenCalled();
  });

  it("is on for the member who turned it on, and keeps the server's row current", async () => {
    const { deps } = setup({ endpoint: ENDPOINT, keys: KEYS, userId: "u1" });
    expect(await push.checkNativePush("u1", deps)).toBe("on");
    expect(deps.refresh).toHaveBeenCalledWith({ endpoint: ENDPOINT, keys: KEYS, deviceLabel: "Hearth app on iPhone or iPad" });
  });

  it("unregisters a phone that another member turned it on for", async () => {
    const { plugin, deps } = setup({ endpoint: ENDPOINT, keys: KEYS, userId: "u2" });
    expect(await push.checkNativePush("u1", deps)).toBe("off");
    expect(plugin.unregister).toHaveBeenCalledTimes(1);
    expect(deps.refresh).not.toHaveBeenCalled();
    expect(deps.save).not.toHaveBeenCalled();
  });

  it("unregisters a phone the server has no row for, such as one removed from another device", async () => {
    const { plugin, deps } = setup({ endpoint: ENDPOINT, keys: KEYS, userId: "u1" });
    deps.refresh.mockResolvedValueOnce({ registered: false });
    expect(await push.checkNativePush("u1", deps)).toBe("off");
    expect(plugin.unregister).toHaveBeenCalledTimes(1);
  });

  it("saves the phone again under its new address when its push token changed", async () => {
    const { deps } = setup({ endpoint: ENDPOINT, keys: KEYS, userId: "u1", previousEndpoint: "https://push.example/push/ios/old" });
    expect(await push.checkNativePush("u1", deps)).toBe("on");
    expect(deps.save).toHaveBeenCalledWith(expect.objectContaining({ endpoint: ENDPOINT, previousEndpoint: "https://push.example/push/ios/old" }));
    expect(deps.refresh).not.toHaveBeenCalled();
  });

  it("keeps the phone's own Reminders off while push is on, so a cancel that failed is tried again", async () => {
    const { deps } = setup({ endpoint: ENDPOINT, keys: KEYS, userId: "u1" });
    deps.turnOffLocal.mockRejectedValueOnce(new Error("no answer"));
    expect(await push.checkNativePush("u1", deps)).toBe("on");
    expect(await push.checkNativePush("u1", deps)).toBe("on");
    expect(deps.turnOffLocal).toHaveBeenCalledTimes(2);
  });

  it("leaves the phone's own Reminders alone when push is off", async () => {
    const { deps } = setup();
    await push.checkNativePush("u1", deps);
    expect(deps.turnOffLocal).not.toHaveBeenCalled();
  });

  it("keeps trying to save a changed token until the server has it, and never unregisters over a failed save", async () => {
    const old = "https://push.example/push/ios/old";
    const { plugin, deps } = setup({ endpoint: ENDPOINT, keys: KEYS, userId: "u1", previousEndpoint: old });
    deps.save.mockRejectedValueOnce(new Error("offline"));
    await expect(push.checkNativePush("u1", deps)).rejects.toThrow("offline");
    expect(await push.checkNativePush("u1", deps)).toBe("on");
    expect(deps.save).toHaveBeenLastCalledWith({ endpoint: ENDPOINT, keys: KEYS, deviceLabel: "Hearth app on iPhone or iPad", previousEndpoint: old });
    expect(plugin.register).not.toHaveBeenCalled();
    expect(plugin.unregister).not.toHaveBeenCalled();
  });

  it("unregisters a phone whose changed token the server refuses", async () => {
    const { plugin, deps } = setup({ endpoint: ENDPOINT, keys: KEYS, userId: "u1", previousEndpoint: "https://push.example/push/ios/old" });
    deps.save.mockResolvedValueOnce({ error: "This push subscription belongs to another account." });
    expect(await push.checkNativePush("u1", deps)).toBe("off");
    expect(plugin.unregister).toHaveBeenCalledTimes(1);
  });

  it("fails when the app doesn't answer, instead of waiting for ever", async () => {
    vi.useFakeTimers();
    try {
      const { plugin, deps } = setup();
      plugin.current.mockReturnValueOnce(new Promise(() => {}));
      const check = push.checkNativePush("u1", deps);
      const failed = expect(check).rejects.toThrow("didn't respond");
      await vi.advanceTimersByTimeAsync(push.NATIVE_PUSH_ANSWER_MS);
      await failed;
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("turnOffNativePush", () => {
  it("removes the server's row, then unregisters the phone", async () => {
    const { plugin, deps } = setup({ endpoint: ENDPOINT, keys: KEYS, userId: "u1" });
    expect((await push.turnOffNativePush(deps))?.success).toBe("Reminders are off for this phone.");
    expect(deps.remove).toHaveBeenCalledWith({ endpoint: ENDPOINT });
    expect(plugin.unregister).toHaveBeenCalledTimes(1);
  });

  it("stays on when the server couldn't remove the row", async () => {
    const { plugin, deps } = setup({ endpoint: ENDPOINT, keys: KEYS, userId: "u1" });
    deps.remove.mockResolvedValueOnce({ error: "You're signed out. Sign in again to change push reminders." });
    expect((await push.turnOffNativePush(deps))?.error).toContain("signed out");
    expect(plugin.unregister).not.toHaveBeenCalled();
  });
});

describe("nativePushRegistration", () => {
  it("is the phone's registration for signing out, and undefined when there is none or the app can't be asked", async () => {
    expect(await push.nativePushRegistration(setup({ endpoint: ENDPOINT, keys: KEYS, userId: "u1" }).plugin)).toEqual({ endpoint: ENDPOINT, keys: KEYS });
    expect(await push.nativePushRegistration(setup().plugin)).toBeUndefined();
    const { plugin } = setup({ endpoint: ENDPOINT, keys: KEYS });
    plugin.current.mockRejectedValueOnce(new Error("no bridge"));
    expect(await push.nativePushRegistration(plugin)).toBeUndefined();
    capacitor.plugin = false;
    expect(await push.nativePushRegistration()).toBeUndefined();
  });
});

describe("nativePushSubscription", () => {
  it("is null in a browser and when push is off, and droppable when it is on", async () => {
    capacitor.native = false;
    expect(await push.nativePushSubscription(setup({ endpoint: ENDPOINT }).plugin)).toBeNull();
    capacitor.native = true;
    expect(await push.nativePushSubscription(setup().plugin)).toBeNull();

    const { plugin } = setup({ endpoint: ENDPOINT, keys: KEYS, userId: "u1" });
    const sub = await push.nativePushSubscription(plugin);
    expect(sub?.endpoint).toBe(ENDPOINT);
    expect(await sub?.unsubscribe()).toBe(true);
    expect(plugin.unregister).toHaveBeenCalledTimes(1);
  });
});

describe("openTappedPushes", () => {
  it("opens only a path on this server", async () => {
    const { plugin, tapped } = setup();
    const open = vi.fn();
    push.openTappedPushes(open, plugin);
    await Promise.resolve();
    for (const url of ["/contracts/c1", "https://evil.example/x", "//evil.example", undefined, 7]) tapped[0]({ url });
    expect(open.mock.calls).toEqual([["/contracts/c1"]]);
  });
});
