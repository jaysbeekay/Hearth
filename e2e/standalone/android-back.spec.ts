import { expect, test, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";

// #833 — Android's Back button (or gesture) on the app's own screens. The App
// plugin hands every press to its "backButton" listeners, and does nothing
// itself when there are none and the web view has no history.

const shellUrl = pathToFileURL(`${process.cwd()}/ios-shell/www/index.html`).toString();

interface BackTest {
  press: () => void;
  minimized: number;
}

async function launch(page: Page, { unlocked = true, newInstall = false } = {}) {
  await page.addInitScript(({ isUnlocked, isNew }) => {
    const preferences = new Map<string, string>();
    const backListeners: (() => void)[] = [];
    const back: BackTest = { press: () => backListeners.forEach((listener) => listener()), minimized: 0 };
    const active = isUnlocked ? { standalone_mode: { identifier: "standalone_mode", isActive: true } } : {};
    (window as Window & { __backTest?: BackTest }).__backTest = back;
    (window as Window & { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "android",
      Plugins: {
        App: {
          addListener: (event: string, listener: () => void) => {
            if (event === "backButton") backListeners.push(listener);
            return Promise.resolve({ remove: async () => undefined });
          },
          minimizeApp: async () => {
            back.minimized += 1;
          },
        },
        Preferences: {
          get: async ({ key }: { key: string }) => ({ value: preferences.get(key) ?? null }),
          set: async ({ key, value }: { key: string; value: string }) => {
            preferences.set(key, value);
          },
          remove: async ({ key }: { key: string }) => {
            preferences.delete(key);
          },
        },
        ServerConfig: { getServerUrl: async () => ({ url: "" }), setServerUrl: async () => ({}) },
        Purchases: {
          configure: async () => ({}),
          getCustomerInfo: async () => ({ customerInfo: { entitlements: { active } } }),
          getOfferings: async () => ({ current: null, all: {} }),
        },
        CapacitorSQLite: {
          createConnection: async () => ({}),
          open: async () => ({}),
          execute: async () => ({ changes: { changes: 0 } }),
          run: async () => ({ changes: { changes: 1 } }),
          query: async ({ statement }: { statement: string }) => ({
            values: !isNew && statement.includes("FROM local_profile") ? [{ id: 1, default_currency: "AUD" }] : [],
          }),
          isSecretStored: async () => ({ result: true }),
          setEncryptionSecret: async () => ({}),
          isDatabase: async () => ({ result: true }),
          isDatabaseEncrypted: async () => ({ result: true }),
        },
      },
    };
  }, { isUnlocked: unlocked, isNew: newInstall });
  await page.goto(shellUrl);
}

const pressBack = (page: Page) => page.evaluate(() => (window as unknown as { __backTest: BackTest }).__backTest.press());
const minimized = (page: Page) => page.evaluate(() => (window as unknown as { __backTest: BackTest }).__backTest.minimized);

test("Back on Connect returns to the first screen, then leaves the app", async ({ page }) => {
  await launch(page);
  await page.locator("#choose-connected").click();
  await expect(page.locator("#connected-screen")).toBeVisible();

  await pressBack(page);
  await expect(page.locator("#mode-screen")).toBeVisible();
  await expect(page.locator("#connected-screen")).toBeHidden();
  expect(await minimized(page)).toBe(0);

  await pressBack(page);
  await expect.poll(() => minimized(page)).toBe(1);
});

test("Back on the purchase screen returns to the first screen", async ({ page }) => {
  await launch(page, { unlocked: false });
  await page.locator("#choose-standalone").click();
  await expect(page.locator("#paywall-screen")).toBeVisible();

  await pressBack(page);
  await expect(page.locator("#mode-screen")).toBeVisible();
  expect(await minimized(page)).toBe(0);
});

test("Back on the currency question returns to the first screen (#818)", async ({ page }) => {
  await launch(page, { newInstall: true });
  await page.locator("#choose-standalone").click();
  await expect(page.locator("#currency-screen")).toBeVisible();

  await pressBack(page);
  await expect(page.locator("#mode-screen")).toBeVisible();
  expect(await minimized(page)).toBe(0);
});

test("Back in standalone mode follows the on-screen Back, and leaves from a tab", async ({ page }) => {
  await launch(page);
  await page.locator("#choose-standalone").click();
  const title = page.locator("#view-title");
  await expect(title).toHaveText("Dashboard");

  await page.locator('.nav-item[data-nav="more"]').click();
  await expect(title).toHaveText("More");
  await page.locator('#mobile-view [data-nav="settings"]').first().click();
  await expect(title).toHaveText("Settings");

  await pressBack(page);
  await expect(title).toHaveText("More");
  await pressBack(page);
  await expect(title).toHaveText("Dashboard");
  expect(await minimized(page)).toBe(0);

  await pressBack(page);
  await expect.poll(() => minimized(page)).toBe(1);
  await expect(title).toHaveText("Dashboard");
});

test("Back on the http warning cancels it, and doesn't connect (#799)", async ({ page }) => {
  await launch(page);
  await page.getByRole("button", { name: "Connect to my server" }).click();
  await page.locator("#server-url").fill("http://192.168.1.20:3000");
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.locator("#http-warning-screen")).toBeVisible();
  await pressBack(page);
  await expect(page.locator("#connected-screen")).toBeVisible();
  await expect(page.locator("#connected-status")).toHaveText("Not connected.");
  expect(await minimized(page)).toBe(0);
});
