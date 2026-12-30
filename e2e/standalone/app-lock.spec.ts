import { expect, test, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { switchMode } from "./buttons";

const shellUrl = pathToFileURL(`${process.cwd()}/ios-shell/www/index.html`).toString();

// App lock (#841). The native AppLock plugin is stubbed: it keeps the setting,
// answers each check with what the test says, and works out from the page's
// (fixed) clock how long the app was away. The real plugins are
// AppLockPlugin.swift and AppLockPlugin.java.
const RECORD = "Secret gym contract";
const START = new Date("2026-12-31T23:59:30+11:00");
type Answer = "pass" | "cancel" | "fail" | "wait" | "nonsense";
type Boot = {
  enabled?: boolean;
  hasPasscode?: boolean;
  answers?: Answer[];
  mode?: "standalone" | "connected" | null;
  route?: string;
  statusFails?: boolean;
  blocksScreenshots?: boolean;
  /** Phone reminders are on, and this is what the phone says about notifications. */
  notifications?: "granted" | "denied";
  /** Another app sent Hearth a file, which is waiting (#1112). */
  sharedFile?: boolean;
};
type LockTest = {
  enabled: boolean;
  hasPasscode: boolean;
  answers: Answer[];
  checks: number;
  covered: boolean;
  active: boolean;
  route: string | null;
  finishCheck: (() => void) | null;
  releaseQueries: (() => void) | null;
  holdQueries: boolean;
  notifications: string;
  scheduled: number;
  shareCalls: string[];
  fileArrives: () => void;
  leave: () => void;
  comeBack: () => void;
};
type TestWindow = Window & { __lock: LockTest; Capacitor?: unknown };

async function boot(page: Page, options: Boot = {}) {
  await page.clock.setFixedTime(START);
  await page.addInitScript(
    ({ options: o, record }) => {
      const preferences = new Map<string, string>();
      if (o.mode !== null) preferences.set("hearth.mobile.runtimeMode", o.mode ?? "standalone");
      if (o.notifications) preferences.set("hearth.mobile.localRemindersEnabled", "true");
      const listeners: Record<string, ((event?: unknown) => void)[]> = {};
      const listen = (event: string, listener: () => void) => {
        (listeners[event] ??= []).push(listener);
        return Promise.resolve({ remove: async () => undefined });
      };
      const fire = (event: string, data?: unknown) => (listeners[event] ?? []).forEach((listener) => listener(data));
      let leftAt: number | null = null;
      const lock: LockTest = {
        enabled: o.enabled ?? false,
        hasPasscode: o.hasPasscode ?? true,
        answers: o.answers ?? [],
        checks: 0,
        covered: false,
        active: false,
        route: o.route ?? null,
        finishCheck: null,
        releaseQueries: null,
        holdQueries: false,
        notifications: o.notifications ?? "granted",
        scheduled: 0,
        shareCalls: [],
        fileArrives: () => fire("sharedFile"),
        leave: () => {
          if (!lock.enabled || !lock.active) return;
          lock.covered = true;
          leftAt = Date.now();
        },
        comeBack: () => {
          fire("resume");
          if (leftAt !== null) fire("returned", { awayMs: Date.now() - leftAt });
        },
      };
      const check = async () => {
        lock.checks += 1;
        const answer = lock.answers.shift() ?? "pass";
        if (answer === "wait") await new Promise<void>((resolve) => (lock.finishCheck = resolve));
        if (answer === "cancel") throw new Error("Cancelled");
        if (answer === "fail") throw new Error("Failed");
        return answer;
      };
      (window as unknown as TestWindow).__lock = lock;
      const contract = { id: "c1", title: record, category: "OTHER", status: "ACTIVE", provider: "Gym", end_date: "2027-03-01", reminder_days_before: "7,1", cost: 10, currency: "AUD", billing_frequency: "MONTHLY" };
      (window as unknown as TestWindow).Capacitor = {
        getPlatform: () => "ios",
        Plugins: {
          AppLock: {
            addListener: listen,
            getStatus: async () => {
              if (o.statusFails) throw new Error("Failed");
              return { enabled: lock.enabled, hasPasscode: lock.hasPasscode, ...(o.blocksScreenshots ? { blocksScreenshots: true } : {}) };
            },
            setEnabled: async ({ enabled }: { enabled: boolean }) => {
              if (lock.hasPasscode) await check();
              else if (enabled) throw new Error("Failed");
              lock.enabled = enabled;
            },
            unlock: async () => {
              if (!lock.hasPasscode) return { result: "noPasscode" };
              return { result: (await check()) === "nonsense" ? "?" : "unlocked" };
            },
            setActive: async ({ active }: { active: boolean }) => {
              lock.active = active;
              if (!active) lock.covered = false;
            },
            uncover: async () => {
              lock.covered = false;
              leftAt = null;
            },
          },
          ...(o.notifications
            ? {
                LocalNotifications: {
                  checkPermissions: async () => ({ display: lock.notifications }),
                  requestPermissions: async () => ({ display: lock.notifications }),
                  createChannel: async () => undefined,
                  cancel: async () => undefined,
                  getPending: async () => ({ notifications: [] }),
                  schedule: async ({ notifications }: { notifications: unknown[] }) => void (lock.scheduled += notifications.length),
                  addListener: async (_event: string, listener: (action: { notification: unknown }) => void) => {
                    (window as unknown as { __tapReminder?: typeof listener }).__tapReminder = listener;
                    return { remove: async () => undefined };
                  },
                },
              }
            : {}),
          ...(o.sharedFile
            ? {
                HearthShare: {
                  addListener: listen,
                  // A file the native side refused: nothing here stores files.
                  pending: async () => {
                    lock.shareCalls.push("pending");
                    return lock.shareCalls.includes("clear") ? {} : { error: "too-large" };
                  },
                  clear: async () => void lock.shareCalls.push("clear"),
                },
              }
            : {}),
          App: { addListener: listen, minimizeApp: async () => undefined },
          Intents: {
            addListener: listen,
            consumePendingRoute: async () => {
              const route = lock.route;
              lock.route = null;
              return route ? { route, path: "/dashboard" } : {};
            },
          },
          Preferences: {
            get: async ({ key }: { key: string }) => ({ value: preferences.get(key) ?? null }),
            set: async ({ key, value }: { key: string; value: string }) => void preferences.set(key, value),
            remove: async ({ key }: { key: string }) => void preferences.delete(key),
          },
          ServerConfig: { getServerUrl: async () => ({ url: "" }) },
          Purchases: {
            configure: async () => ({}),
            getCustomerInfo: async () => ({ customerInfo: { entitlements: { active: { standalone_mode: {} } } } }),
          },
          CapacitorSQLite: {
            createConnection: async () => ({}),
            open: async () => ({}),
            execute: async () => ({}),
            run: async () => ({}),
            query: async ({ statement }: { statement: string }) => {
              // Not a new install, so the app doesn't ask for a currency first (#818).
              if (statement.startsWith("SELECT id FROM local_profile")) return { values: [{ id: "local" }] };
              if (lock.holdQueries) await new Promise<void>((resolve) => {
                const earlier = lock.releaseQueries;
                lock.releaseQueries = () => { earlier?.(); resolve(); };
              });
              return { values: /FROM contracts\b/.test(statement) ? [contract] : [] };
            },
            isSecretStored: async () => ({ result: true }),
            isDatabase: async () => ({ result: true }),
            isDatabaseEncrypted: async () => ({ result: true }),
          },
        },
      };
    },
    { options, record: RECORD },
  );
  await page.goto(shellUrl);
}

const lock = <T,>(page: Page, read: (test: LockTest) => T) =>
  page.evaluate(`(${read.toString()})(window.__lock)`) as Promise<T>;

async function away(page: Page, ms: number) {
  await lock(page, (t) => t.leave());
  await page.clock.setFixedTime(new Date((await page.evaluate(() => Date.now())) + ms));
  await lock(page, (t) => t.comeBack());
}

async function expectLocked(page: Page) {
  await expect(page.locator("#lock-screen")).toBeVisible();
  await expect(page.locator("#standalone-screen")).toBeHidden();
  await expect(page.locator("#mobile-view")).toBeEmpty();
  await expect(page.locator("#standalone-status")).toBeEmpty();
  expect(await page.content()).not.toContain(RECORD);
}

async function openContracts(page: Page) {
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await expect(page.locator("#mobile-view")).toContainText(RECORD);
}

async function openSettings(page: Page) {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view [data-nav="settings"]').first().click();
  await expect(page.locator("#app-lock-card")).toBeVisible();
}

test.describe("opening the app", () => {
  test("it is off by default and asks for nothing", async ({ page }) => {
    await boot(page);
    await openContracts(page);
    await away(page, 3_600_000);
    await expect(page.locator("#mobile-view")).toContainText(RECORD);
    expect(await lock(page, (t) => t.checks)).toBe(0);
    await openSettings(page);
    await expect(page.locator("#app-lock-card")).toContainText("Off");
    await expect(page.locator("#app-lock-card")).not.toContainText("screenshots");
  });

  test("a cold start shows nothing until the check passes", async ({ page }) => {
    await boot(page, { enabled: true, answers: ["wait"] });
    await expectLocked(page);
    await expect(page.locator("#unlock-button")).toBeDisabled();
    await lock(page, (t) => t.finishCheck?.());
    await openContracts(page);
    await expect(page.locator("#lock-screen")).toBeHidden();
  });

  for (const answer of ["cancel", "fail", "nonsense"] as const) {
    test(`a check that ends in "${answer}" stays locked, and can be tried again`, async ({ page }) => {
      await boot(page, { enabled: true, answers: [answer, answer, "pass"] });
      const button = page.locator("#unlock-button");
      await expect(button).toBeEnabled();
      await expect(button).toHaveText(answer === "cancel" ? "Unlock" : "Try again");
      await expect(page.locator("#lock-status")).toBeVisible({ visible: answer !== "cancel" });
      await button.click();
      await expect.poll(() => lock(page, (t) => t.checks)).toBe(2);
      await expect(button).toBeEnabled();
      await expectLocked(page);
      await button.click();
      await openContracts(page);
    });
  }

  test("a setting that can't be read counts as on", async ({ page }) => {
    await boot(page, { statusFails: true, answers: ["cancel"] });
    await expectLocked(page);
  });

  test("choosing standalone mode again asks again", async ({ page }) => {
    await boot(page, { enabled: true, answers: ["pass", "cancel"] });
    await openContracts(page);
    await switchMode(page);
    expect(await lock(page, (t) => t.active)).toBe(false);
    await page.locator("#choose-standalone").click();
    await expectLocked(page);
  });

  test("connected mode is never locked or covered", async ({ page }) => {
    await boot(page, { enabled: true, mode: "connected" });
    await expect(page.locator("#connected-screen")).toBeVisible();
    await lock(page, (t) => t.leave());
    expect(await lock(page, (t) => [t.checks, t.covered])).toEqual([0, false]);
  });

  test("a phone whose passcode was removed opens, and says why", async ({ page }) => {
    await boot(page, { enabled: true, hasPasscode: false });
    await expect(page.locator("#standalone-status")).toContainText("this phone has no passcode");
    await openContracts(page);
    await openSettings(page);
    await expect(page.locator("#app-lock-card")).toContainText("Hearth opens without asking");
    await page.getByRole("button", { name: "Turn off app lock" }).click();
    await expect(page.locator("#app-lock-card")).toContainText("Off");
  });
});

test.describe("coming back", () => {
  // Starts 30 seconds before the new year, so the minute crosses it.
  test("under a minute stays open, and the cover comes off", async ({ page }) => {
    await boot(page, { enabled: true });
    await openContracts(page);
    await lock(page, (t) => t.leave());
    expect(await lock(page, (t) => t.covered)).toBe(true);
    await away(page, 59_999);
    await expect(page.locator("#mobile-view")).toContainText(RECORD);
    expect(await lock(page, (t) => [t.checks, t.covered])).toEqual([1, false]);
  });

  test("a reminder tapped while locked opens its record once unlocked (#1080)", async ({ page }) => {
    await boot(page, { enabled: true, answers: ["pass", "cancel", "pass"], notifications: "granted" });
    await openContracts(page);
    await away(page, 60_000);
    await expectLocked(page);
    await page.evaluate(() =>
      (window as unknown as { __tapReminder: (action: { notification: unknown }) => void }).__tapReminder({
        notification: { id: 1, extra: { source: "hearth-standalone", recordType: "contracts", recordId: "c1" } },
      }),
    );
    await expectLocked(page);
    await page.locator("#unlock-button").click();
    await expect(page.locator("#mobile-view .hero-card h2")).toHaveText(RECORD);
  });

  test("a minute or more locks, and the lock screen is up before the cover comes off", async ({ page }) => {
    await boot(page, { enabled: true, answers: ["pass", "cancel", "pass"] });
    await openContracts(page);
    await page.evaluate(() => {
      const plugin = (window as unknown as { Capacitor: { Plugins: { AppLock: { uncover: () => Promise<void> } } } }).Capacitor.Plugins.AppLock;
      const uncover = plugin.uncover;
      plugin.uncover = () => {
        document.body.dataset.uncoveredWith = document.getElementById("mobile-view")!.innerHTML.length + (document.getElementById("lock-screen")!.hidden ? " open" : " locked");
        return uncover();
      };
    });
    await away(page, 60_000);
    await expectLocked(page);
    await expect(page.locator("body")).toHaveAttribute("data-uncovered-with", "0 locked");
    await page.locator("#unlock-button").click();
    await expect(page.locator("#mobile-view")).toContainText(RECORD);
  });

  test("a half-filled form is still there after unlocking", async ({ page }) => {
    await boot(page, { enabled: true, answers: ["pass", "wait"], route: "addContract" });
    const title = page.locator('form[data-save-type="contracts"] input[name="title"]');
    await title.fill("Half typed");
    await away(page, 60_000);
    await expectLocked(page);
    await lock(page, (t) => t.finishCheck?.());
    await expect(title).toHaveValue("Half typed");
  });

  test("a shortcut opens its screen only after unlocking", async ({ page }) => {
    await boot(page, { enabled: true, answers: ["cancel"], route: "addContract" });
    await expectLocked(page);
    await page.locator("#unlock-button").click();
    await expect(page.locator('form[data-save-type="contracts"]')).toBeVisible();

    await lock(page, (t) => { t.answers = ["cancel"]; });
    await away(page, 60_000);
    await expectLocked(page);
    await lock(page, (t) => { t.route = "addProduct"; t.comeBack(); });
    await expectLocked(page);
    expect(await lock(page, (t) => t.route)).toBe("addProduct");
    await page.locator("#unlock-button").click();
    await expect(page.locator('form[data-save-type="products"]')).toBeVisible();
  });

  test("a screen still loading when it locks is drawn only after unlocking", async ({ page }) => {
    await boot(page, { enabled: true, answers: ["pass", "wait"] });
    await openContracts(page);
    await lock(page, (t) => { t.holdQueries = true; });
    await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
    await away(page, 60_000);
    await expectLocked(page);
    await lock(page, (t) => { t.holdQueries = false; t.releaseQueries?.(); });
    // app.js has finished loading and put the drawing off.
    await page.waitForFunction("renderAfterUnlock");
    await expectLocked(page);
    await lock(page, (t) => t.finishCheck?.());
    await expect(page.locator("#view-title")).toHaveText("Documents");
    await expect(page.locator("#mobile-view")).not.toBeEmpty();
  });
});

// #934 — work can finish, and the phone's Settings can change, while it's locked.
test.describe("what happened while it was locked", () => {
  test("every message shows after unlocking, with its Undo", async ({ page }) => {
    await boot(page, { enabled: true, answers: ["pass", "wait"] });
    await openContracts(page);
    await away(page, 60_000);
    await expectLocked(page);
    await page.evaluate(`
      showStandaloneStatus("${RECORD} deleted.", true, { run: async () => { document.body.dataset.undone = "yes"; } });
      showStandaloneStatus("Restore failed.");
    `);
    await expectLocked(page);
    await lock(page, (t) => t.finishCheck?.());
    await expect(page.locator("#standalone-status")).toContainText(`${RECORD} deleted. Restore failed.`);
    await page.locator("#standalone-status").getByRole("button", { name: "Undo" }).click();
    await expect(page.locator("body")).toHaveAttribute("data-undone", "yes");

    // Shown once: the next unlock has nothing to say.
    await page.evaluate("hideStandaloneStatus()");
    await away(page, 60_000);
    await expect(page.locator("#mobile-view")).toContainText(RECORD);
    await expect(page.locator("#standalone-status")).toBeHidden();
  });

  test("a removed passcode is mentioned along with a message", async ({ page }) => {
    await boot(page, { enabled: true, answers: ["pass", "cancel"] });
    await openContracts(page);
    await away(page, 60_000);
    await expectLocked(page);
    await page.evaluate('showStandaloneStatus("Restore failed.")');
    await lock(page, (t) => { t.hasPasscode = false; });
    await page.locator("#unlock-button").click();
    await expect(page.locator("#standalone-status")).toContainText("Restore failed.");
    await expect(page.locator("#standalone-status")).toContainText("this phone has no passcode");
  });

  test("notifications turned back on are noticed after unlocking", async ({ page }) => {
    await boot(page, { enabled: true, answers: ["pass", "wait"], notifications: "denied" });
    await openContracts(page);
    expect(await page.evaluate("state.notificationsOff")).toBe(true);
    await away(page, 60_000);
    await expectLocked(page);
    await lock(page, (t) => { t.notifications = "granted"; });
    // Coming back more than once while locked still checks once.
    for (let i = 0; i < 3; i += 1) await page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));
    await expectLocked(page);
    await lock(page, (t) => t.finishCheck?.());
    await expect.poll(() => lock(page, (t) => t.scheduled)).toBe(2);
    await expect.poll(() => page.evaluate("state.notificationsOff")).toBe(false);
    await page.evaluate("new Promise((resolve) => setTimeout(resolve, 200))");
    expect(await lock(page, (t) => t.scheduled)).toBe(2);
  });
});

test.describe("the setting", () => {
  test("turning it on and off each need a passed check", async ({ page }) => {
    await boot(page, { answers: ["cancel", "fail", "pass", "cancel", "pass"] });
    await openSettings(page);
    const card = page.locator("#app-lock-card");
    const on = card.getByRole("button", { name: "Turn on app lock" });
    const off = card.getByRole("button", { name: "Turn off app lock" });
    const status = page.locator("#standalone-status");

    await on.click();
    await expect(status).toHaveText("App lock not changed.");
    await on.click();
    await expect(status).toHaveText("The check didn't work. App lock not changed.");
    expect(await lock(page, (t) => t.enabled)).toBe(false);
    await on.click();
    await expect(off).toBeVisible();
    await off.click();
    await expect(status).toHaveText("App lock not changed.");
    expect(await lock(page, (t) => t.enabled)).toBe(true);
    await off.click();
    await expect(on).toBeVisible();
    expect(await lock(page, (t) => [t.enabled, t.checks])).toEqual([false, 5]);
  });

  test("it says so only where it blocks screenshots", async ({ page }) => {
    await boot(page, { blocksScreenshots: true });
    await openSettings(page);
    await expect(page.locator("#app-lock-card")).toContainText("You can't take screenshots of Hearth while it is on.");
  });

  test("without a passcode it explains, and can be turned on once one is set", async ({ page }) => {
    await boot(page, { hasPasscode: false });
    await openSettings(page);
    const button = page.getByRole("button", { name: "Turn on app lock" });
    await expect(button).toBeDisabled();
    await expect(page.locator("#app-lock-card")).toContainText("This phone has no passcode. Set one");
    await lock(page, (t) => { t.hasPasscode = true; t.comeBack(); });
    await expect(button).toBeEnabled();
  });
});

// #1112 — a file another app sent names a document, and adding it changes the
// records, so it waits for the unlock like everything else.
test("a file sent to Hearth waits until Hearth is unlocked", async ({ page }) => {
  await boot(page, { enabled: true, sharedFile: true, answers: ["wait"] });
  await expectLocked(page);
  await lock(page, (t) => t.comeBack());
  expect(await lock(page, (t) => t.shareCalls)).toEqual([]);

  await lock(page, (t) => t.finishCheck?.());
  await expect(page.locator("#standalone-status")).toContainText("That file is too large (15MB max). Nothing was added.");
  expect(await lock(page, (t) => t.shareCalls)).toEqual(["pending", "clear"]);
});

test("a file sent to Hearth while it was away and locked waits for the unlock", async ({ page }) => {
  await boot(page, { enabled: true, sharedFile: true });
  await expect(page.locator("#standalone-status")).toContainText("That file is too large");
  await lock(page, (t) => {
    t.shareCalls.length = 0;
    t.answers.push("wait");
  });

  await away(page, 10 * 60 * 1000);
  await expectLocked(page);
  expect(await lock(page, (t) => t.shareCalls)).toEqual([]);
  await lock(page, (t) => t.finishCheck?.());
  await expect.poll(() => lock(page, (t) => t.shareCalls)).toEqual(["pending", "clear"]);
});

test("a file sent to Hearth is taken on coming back within the minute", async ({ page }) => {
  await boot(page, { enabled: true, sharedFile: true });
  await expect(page.locator("#standalone-status")).toContainText("That file is too large");
  await lock(page, (t) => void (t.shareCalls.length = 0));

  await lock(page, (t) => t.leave());
  await away(page, 30_000);
  await expect.poll(() => lock(page, (t) => t.shareCalls)).toEqual(["pending", "clear"]);
  await expect(page.locator("#lock-screen")).toBeHidden();
});

// The native side says a file has arrived only after app lock has heard
// that Hearth is back, so by then it is either locked or staying open.
test("a file that arrives once Hearth is back and unlocked is taken, and one that arrives while locked waits", async ({ page }) => {
  await boot(page, { enabled: true, sharedFile: true, answers: ["pass", "wait"] });
  await expect(page.locator("#standalone-status")).toContainText("That file is too large");
  await lock(page, (t) => void (t.shareCalls.length = 0));
  await lock(page, (t) => t.fileArrives());
  await expect.poll(() => lock(page, (t) => t.shareCalls)).toEqual(["pending", "clear"]);

  await lock(page, (t) => void (t.shareCalls.length = 0));
  await away(page, 10 * 60 * 1000);
  await lock(page, (t) => t.fileArrives());
  await expectLocked(page);
  expect(await lock(page, (t) => t.shareCalls)).toEqual([]);
  await lock(page, (t) => t.finishCheck?.());
  await expect.poll(() => lock(page, (t) => t.shareCalls)).toEqual(["pending", "clear"]);
});
