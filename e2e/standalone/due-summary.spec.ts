import { expect, test, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { switchMode } from "./buttons";

const shellUrl = pathToFileURL(`${process.cwd()}/ios-shell/www/index.html`).toString();

// The answers Siri reads out for "What's due in Hearth" (#542). The native
// side only looks up today's date in what app.js wrote, so the wording and
// all the Due rules are tested here. The Intents plugin is stubbed: it keeps
// every summary written, and null when one is cleared.
type Summary = { version: number; generatedAt: string; answers: Record<string, string>; otherwise: string };
type Rows = Record<string, Record<string, unknown>[]>;
type SummaryTest = { writes: (Summary | null)[]; rows: Rows; failQueries: boolean; resume: () => void };
type Shell = {
  __summaryTest: SummaryTest;
  reminderTargets: () => { title?: string; row: { title?: string; label?: string; description?: string }; health: { enabled: boolean }; entry: { daysLeft: number } | null }[];
  applyRestore: (input: unknown) => Promise<unknown>;
};

test.use({ timezoneId: "Australia/Sydney" });

const NOW = "2026-12-23T23:58:00+11:00";

const contract = (id: string, title: string, endDate: string | null, extra: Record<string, unknown> = {}) => ({
  id, title, end_date: endDate, category: "OTHER", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", updated_at: "2026-01-01", ...extra,
});

async function boot(page: Page, options: { rows?: Rows; mode?: string; entitled?: boolean; purchaseCheckFails?: boolean; modules?: string; now?: string; serverUrl?: string; lock?: "on" | "off" | "unreadable" } = {}) {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.clock.setFixedTime(new Date(options.now ?? NOW));
  await page.addInitScript(({ rows, mode, entitled, purchaseCheckFails, modules, serverUrl, lock }) => {
    const preferences = new Map<string, string>();
    if (mode) preferences.set("hearth.mobile.runtimeMode", mode);
    if (modules) preferences.set("hearth.mobile.enabledStandaloneModules", modules);
    const listeners: (() => void)[] = [];
    const harness: SummaryTest = {
      writes: [],
      rows: rows ?? {},
      failQueries: false,
      resume: () => listeners.forEach((listener) => listener()),
    };
    // App lock (#841): only there when a test asks for it. Each check passes.
    let lockOn = lock === "on";
    const AppLock = {
      addListener: async () => ({}),
      getStatus: async () => {
        if (lock === "unreadable") throw new Error("Failed");
        return { enabled: lockOn, hasPasscode: true };
      },
      setEnabled: async ({ enabled }: { enabled: boolean }) => void (lockOn = enabled),
      unlock: async () => ({ result: "unlocked" }),
      setActive: async () => undefined,
      uncover: async () => undefined,
    };
    const active = entitled === false ? {} : { standalone_mode: { identifier: "standalone_mode" } };
    Object.assign(window, {
      __summaryTest: harness,
      __hearthStandaloneTest: { onConnectedNavigate: () => undefined },
      Capacitor: {
        getPlatform: () => "ios",
        Plugins: {
          ...(lock ? { AppLock } : {}),
          Intents: {
            consumePendingRoute: async () => ({}),
            addListener: async () => ({}),
            setDueSummary: async ({ summary }: { summary: string }) => void harness.writes.push(JSON.parse(summary)),
            clearDueSummary: async () => void harness.writes.push(null),
          },
          App: { addListener: async (event: string, listener: () => void) => void (event === "resume" && listeners.push(listener)) },
          Preferences: {
            get: async ({ key }: { key: string }) => ({ value: preferences.get(key) ?? null }),
            set: async ({ key, value }: { key: string; value: string }) => void preferences.set(key, value),
            remove: async ({ key }: { key: string }) => void preferences.delete(key),
          },
          ServerConfig: { getServerUrl: async () => ({ url: serverUrl ?? "" }), setServerUrl: async () => ({}) },
          Purchases: {
            configure: async () => ({}),
            getCustomerInfo: async () => {
              if (purchaseCheckFails) throw new Error("store unreachable");
              return { customerInfo: { entitlements: { active } } };
            },
            getOfferings: async () => ({ current: null, all: {} }),
          },
          CapacitorSQLite: {
            createConnection: async () => ({}),
            open: async () => ({}),
            execute: async () => ({}),
            run: async () => ({}),
            executeSet: async () => ({}),
            query: async ({ statement }: { statement: string }) => {
              if (harness.failQueries) throw new Error("database closed");
              // Not a new install, so the app doesn't ask for a currency first (#818).
              if (statement.startsWith("SELECT id FROM local_profile")) return { values: [{ id: "local" }] };
              const table = /^SELECT \* FROM (\w+)/.exec(statement)?.[1] ?? "";
              return { values: harness.rows[table] ?? [] };
            },
            isSecretStored: async () => ({ result: true }),
            isDatabase: async () => ({ result: true }),
            isDatabaseEncrypted: async () => ({ result: true }),
          },
        },
      },
    });
  }, options);
  await page.goto(shellUrl);
  return pageErrors;
}

const latest = (page: Page) => page.evaluate(() => (window as unknown as Shell).__summaryTest.writes.at(-1));
const writeCount = (page: Page) => page.evaluate(() => (window as unknown as Shell).__summaryTest.writes.length);
async function written(page: Page) {
  await expect.poll(() => latest(page)).toBeTruthy();
  return (await latest(page)) as Summary;
}

test("lists overdue things first, then what's due in 30 days, as Reminder health has them", async ({ page }) => {
  const errors = await boot(page, {
    mode: "standalone",
    rows: {
      contracts: [
        contract("c1", "Broadband", "2027-01-10"),
        contract("c2", "Gym", "2026-12-21"),
        contract("c3", "Cancelled", "2026-12-24", { status: "CANCELLED" }),
        contract("c4", "Held", "2026-12-24", { extraction_pending: 1 }),
        contract("c5", "Phone", "2027-01-15", { renewal_type: "AUTO_RENEW", notice_period_days: 14 }),
        contract("c6", "Just renews", "2026-12-30", { renewal_type: "AUTO_RENEW" }),
        contract("c7", "Day 30", "2027-01-22"),
        contract("c8", "Day 31", "2027-01-23"),
        contract("c9", "No date", null),
      ],
      products: [
        { id: "p1", description: "Fridge", warranty_end_date: "2026-12-23" },
        { id: "p2", description: "Lapsed", warranty_end_date: "2026-12-01" },
      ],
      vehicles: [{ id: "v1", label: "Corolla", rego_expiry: "2026-12-28" }],
    },
  });
  const summary = await written(page);
  expect(summary.version).toBe(1);
  expect(summary.generatedAt).toBe(new Date(NOW).toISOString());
  expect(summary.answers["2026-12-23"]).toBe(
    "1 overdue and 5 due in the next 30 days. Gym, expired 2 days ago. Fridge, warranty ends today. " +
      "Corolla, registration due 28 Dec. Phone, cancel by 1 Jan 2027. Broadband, expires 10 Jan 2027. And 1 more.",
  );
  const health = await page.evaluate(() =>
    (window as unknown as Shell).reminderTargets().filter((t) => t.health.enabled && t.entry && t.entry.daysLeft <= 30).map((t) => t.title ?? t.row.title ?? t.row.label ?? t.row.description),
  );
  expect(health.sort()).toEqual(["Broadband", "Corolla", "Day 30", "Fridge", "Gym", "Phone"]);
  expect(errors).toEqual([]);
});

test("each later day has its own answer, so one asked after midnight is right", async ({ page }) => {
  await boot(page, {
    mode: "standalone",
    rows: {
      contracts: [
        contract("c1", "Gym", "2026-12-23"),
        contract("c2", "Car policy", "2026-12-23", { renewal_type: "FIXED_TERM", category: "CAR_INSURANCE", vehicle_id: "v1" }),
        contract("c3", "Next month", "2027-01-23"),
      ],
      vehicles: [{ id: "v1", label: "Corolla" }],
    },
  });
  const { answers, otherwise } = await written(page);
  expect(answers["2026-12-23"]).toBe("2 due in the next 30 days. Gym, expires today. Car policy, ends today.");
  // The fixed-term policy has ended, so the Vehicle's own insurance is overdue.
  expect(answers["2026-12-24"]).toBe(
    "2 overdue and 1 due in the next 30 days. Gym, expired yesterday. Corolla, insurance expired yesterday. " +
      "Next month, expires 23 Jan 2027. Last updated yesterday.",
  );
  expect(answers["2027-01-01"]).toContain("Next month, expires 23 Jan. Last updated 23 Dec 2026.");
  // A month of answers, then only a request to open Hearth.
  expect(Object.keys(answers)).toHaveLength(31);
  expect(Object.keys(answers).at(-1)).toBe("2027-01-22");
  expect(otherwise).toBe("Hearth last checked what's due on 23 Dec 2026. Open Hearth to update it, then ask again.");
});

test("says so when nothing is due", async ({ page }) => {
  await boot(page, { mode: "standalone" });
  expect((await written(page)).answers["2026-12-23"]).toBe("Nothing is due in the next 30 days.");
});

test("a record with no reminder days of its own uses the default, so it is still named", async ({ page }) => {
  await boot(page, { mode: "standalone", rows: { contracts: [contract("c1", "Gym", "2026-12-21", { reminder_days_before: "" })] } });
  expect((await written(page)).answers["2026-12-23"]).toBe("1 overdue. Gym, expired 2 days ago.");
});

test("resuming the app after midnight starts the summary again from the new day", async ({ page }) => {
  await boot(page, { mode: "standalone", rows: { contracts: [contract("c1", "Gym", "2026-12-23")] } });
  await written(page);
  await page.clock.setFixedTime(new Date("2026-12-24T00:01:00+11:00"));
  await page.evaluate(() => (window as unknown as Shell).__summaryTest.resume());
  await expect.poll(async () => Object.keys((await written(page)).answers)[0]).toBe("2026-12-24");
  expect((await written(page)).answers["2026-12-24"]).toBe("1 overdue. Gym, expired yesterday.");
});

test("a changed record and a hidden module change the summary", async ({ page }) => {
  await boot(page, { mode: "standalone", rows: { vehicles: [{ id: "v1", label: "Corolla", rego_expiry: "2026-12-28" }] } });
  expect((await written(page)).answers["2026-12-23"]).toContain("Corolla");

  await page.evaluate(() => {
    (window as unknown as Shell).__summaryTest.rows.contracts = [{ id: "c1", title: "Gym", end_date: "2026-12-25", status: "ACTIVE" }];
  });
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await expect.poll(async () => (await written(page)).answers["2026-12-23"]).toContain("Gym, expires 25 Dec.");

  await page.getByRole("button", { name: /^Settings/ }).click();
  await page.locator('[data-toggle-standalone-module="vehicles"]').click();
  await expect.poll(async () => (await written(page)).answers["2026-12-23"]).toBe("1 due in the next 30 days. Gym, expires 25 Dec.");
});

test("moving between screens doesn't write it again, but a failed save is retried", async ({ page }) => {
  await boot(page, { mode: "standalone" });
  await written(page);
  const more = page.locator(".bottom-nav").getByRole("button", { name: "More" });
  await more.click();
  await expect(page.locator("#view-title")).toHaveText("More");
  expect(await writeCount(page)).toBe(1);

  await page.evaluate(() => {
    const shell = window as unknown as Shell & { Capacitor: { Plugins: { Intents: { setDueSummary: unknown } } } };
    const { Intents } = shell.Capacitor.Plugins;
    const save = Intents.setDueSummary;
    Intents.setDueSummary = async () => {
      Intents.setDueSummary = save;
      throw new Error("disk full");
    };
    shell.__summaryTest.rows.contracts = [{ id: "c1", title: "Gym", end_date: "2026-12-25", status: "ACTIVE" }];
  });
  await page.getByRole("button", { name: /^Settings/ }).click();
  await expect(page.locator("#view-title")).toHaveText("Settings");
  expect(await writeCount(page)).toBe(1);
  await more.click();
  await expect.poll(async () => (await written(page)).answers["2026-12-23"]).toContain("Gym");
});

test("leaving standalone mode deletes the summary, and a resume doesn't bring it back", async ({ page }) => {
  await boot(page, { mode: "standalone", rows: { contracts: [contract("c1", "Gym", "2026-12-25")] } });
  await written(page);
  await switchMode(page);
  await expect(page.locator("#mode-screen")).toBeVisible();
  await expect.poll(() => latest(page)).toBeNull();
  const count = await writeCount(page);
  await page.evaluate(() => (window as unknown as Shell).__summaryTest.resume());
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
  expect(await writeCount(page)).toBe(count);
});

test("a restore deletes the old summary, even when the restored records can't be read back", async ({ page }) => {
  await boot(page, { mode: "standalone", rows: { contracts: [contract("c1", "Gym", "2026-12-25")] } });
  await written(page);
  await page.evaluate(async () => {
    const shell = window as unknown as Shell;
    const { CapacitorSQLite } = (window as unknown as { Capacitor: { Plugins: { CapacitorSQLite: { executeSet: unknown } } } }).Capacitor.Plugins;
    CapacitorSQLite.executeSet = async () => {
      shell.__summaryTest.failQueries = true;
      return {};
    };
    await shell.applyRestore({ tables: {}, preferences: {}, stagedKeys: [], mode: "replace" }).catch(() => undefined);
  });
  await expect.poll(() => latest(page)).toBeNull();
});

test("a locked standalone mode replaces the summary with one that names nothing", async ({ page }) => {
  await boot(page, { mode: "standalone", entitled: false, rows: { contracts: [contract("c1", "Gym", "2026-12-25")] } });
  await expect(page.locator("#paywall-screen")).toBeVisible();
  const summary = await written(page);
  expect(summary.answers).toEqual({});
  expect(summary.otherwise).toBe("Standalone mode isn't unlocked on this phone. Open Hearth to unlock it.");
});

test("a purchase check that fails leaves the summary alone", async ({ page }) => {
  await boot(page, { mode: "standalone", purchaseCheckFails: true });
  // The price is looked up last, after anything written for the paywall.
  await expect(page.locator("#paywall-price")).toHaveText("This purchase isn't available right now. Try again later.");
  expect(await writeCount(page)).toBe(0);
});

test("connected mode only says how to see what's due", async ({ page }) => {
  await boot(page, { mode: "connected", serverUrl: "https://saved.hearth.example" });
  const summary = await written(page);
  expect(summary.answers).toEqual({});
  expect(summary.otherwise).toBe('Hearth is connected to your server. Say "Show what\'s due in Hearth" to open it.');
});

const named = (page: Page) => page.evaluate(() => (window as unknown as Shell).__summaryTest.writes.filter((summary) => summary !== null).length);

test("turning app lock on deletes the summary, nothing is written while it is on, and turning it off writes it again", async ({ page }) => {
  await boot(page, { mode: "standalone", lock: "off", rows: { contracts: [contract("c1", "Gym", "2026-12-25")] } });
  expect((await written(page)).answers["2026-12-23"]).toContain("Gym");
  const more = page.locator(".bottom-nav").getByRole("button", { name: "More" });
  await more.click();
  await page.getByRole("button", { name: /^Settings/ }).click();

  await page.getByRole("button", { name: "Turn on app lock" }).click();
  await expect(page.getByRole("button", { name: "Turn off app lock" })).toBeVisible();
  await expect.poll(() => latest(page)).toBeNull();
  const before = await named(page);

  // A changed record, a new day and another screen would each write it.
  await page.evaluate(() => {
    (window as unknown as Shell).__summaryTest.rows.contracts = [{ id: "c2", title: "Phone plan", end_date: "2026-12-26", status: "ACTIVE" }];
  });
  await more.click();
  await expect(page.locator("#view-title")).toHaveText("More");
  await page.clock.setFixedTime(new Date("2026-12-24T00:01:00+11:00"));
  await page.evaluate(() => (window as unknown as Shell).__summaryTest.resume());
  await page.getByRole("button", { name: /^Settings/ }).click();
  await expect(page.locator("#app-lock-card")).toContainText("Siri only says that Hearth is locked.");
  expect(await named(page)).toBe(before);
  expect(await latest(page)).toBeNull();

  await page.getByRole("button", { name: "Turn off app lock" }).click();
  expect((await written(page)).answers["2026-12-24"]).toContain("Phone plan");
});

for (const lock of ["on", "unreadable"] as const) {
  test(`an app lock that is ${lock} at launch deletes the summary, even once unlocked`, async ({ page }) => {
    await boot(page, { mode: "standalone", lock, rows: { contracts: [contract("c1", "Gym", "2026-12-25")] } });
    await expect(page.locator("#view-title")).toHaveText("Dashboard");
    await expect.poll(() => writeCount(page)).toBeGreaterThan(0);
    expect(await latest(page)).toBeNull();
    expect(await named(page)).toBe(0);
  });
}

test("a summary still waiting on the app lock setting isn't written after leaving standalone mode", async ({ page }) => {
  await boot(page, { mode: "standalone", lock: "off", rows: { contracts: [contract("c1", "Gym", "2026-12-25")] } });
  await written(page);
  await page.evaluate(async () => {
    type Lock = { getStatus: () => Promise<unknown> };
    const shell = window as unknown as Shell & { Capacitor: { Plugins: { AppLock: Lock } }; clearDueSummary: () => Promise<void>; render: () => Promise<void> };
    let answer = () => undefined as void;
    shell.Capacitor.Plugins.AppLock.getStatus = () => new Promise((resolve) => (answer = () => resolve({ enabled: false })));
    shell.__summaryTest.rows.contracts = [];
    await shell.render();
    await shell.clearDueSummary();
    answer();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  expect(await latest(page)).toBeNull();
});
