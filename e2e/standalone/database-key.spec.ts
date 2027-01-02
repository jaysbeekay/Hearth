import { expect, test, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { axeViolations } from "../axe";
import { tooSmallHitAreas } from "./hitArea";

const shellUrl = pathToFileURL(`${process.cwd()}/ios-shell/www/index.html`).toString();

// #1192: what the SQLite plugin answers about the database and its key, in the
// plugin's own words (CapacitorSQLite.java and .swift). "rejects" is a call
// that fails.
type Phone = { stored: boolean | "rejects"; exists: boolean; encrypted: boolean | "rejects"; opens: boolean };

const WORKING: Phone = { stored: true, exists: true, encrypted: true, opens: true };
const UNREADABLE: Phone = { stored: "rejects", exists: true, encrypted: "rejects", opens: false };
const LOST: Phone = { stored: false, exists: true, encrypted: "rejects", opens: false };
const WRONG: Phone = { stored: true, exists: true, encrypted: "rejects", opens: false };

async function openOn(page: Page, phone: Phone) {
  await page.addInitScript((initial) => {
    const harness = { phone: initial, calls: [] as string[], modes: [] as string[] };
    const answer = (value: boolean | "rejects", message: string) => {
      if (value === "rejects") throw new Error(message);
      return { result: value };
    };
    (window as unknown as { __keyTest: typeof harness }).__keyTest = harness;
    (window as Window & { Capacitor?: unknown }).Capacitor = {
      getPlatform: () => "android",
      Plugins: {
        Purchases: {
          configure: async () => ({}),
          getCustomerInfo: async () => ({ customerInfo: { entitlements: { active: { standalone_mode: { isActive: true } } } } }),
        },
        Preferences: { get: async () => ({ value: null }), set: async () => ({}), remove: async () => ({}) },
        CapacitorSQLite: {
          isSecretStored: async () => answer(harness.phone.stored, "IsSecretStored: Keystore operation failed"),
          setEncryptionSecret: async () => {
            harness.calls.push("setEncryptionSecret");
          },
          isDatabase: async () => ({ result: harness.phone.exists }),
          isDatabaseEncrypted: async () => answer(harness.phone.encrypted, "IsDatabaseEncrypted: Database unknown"),
          createConnection: async ({ mode }: { mode: string }) => {
            harness.modes.push(mode);
          },
          open: async () => {
            if (!harness.phone.opens) throw new Error("Open: file is not a database");
          },
          execute: async () => {
            harness.calls.push("execute");
            return { changes: { changes: 0 } };
          },
          run: async () => {
            harness.calls.push("run");
            return { changes: { changes: 1 } };
          },
          query: async ({ statement }: { statement: string }) => ({ values: /FROM local_profile/.test(statement) ? [{ id: "local", default_currency: "AUD" }] : [] }),
        },
      },
    };
  }, phone);
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();
}

const harness = (page: Page) => page.evaluate(() => (window as unknown as { __keyTest: { calls: string[]; modes: string[] } }).__keyTest);

// Every call that changes the database or its key goes in `calls`.
const keysMade = async (page: Page) => (await harness(page)).calls.filter((call) => call === "setEncryptionSecret").length;

for (const [name, phone] of [
  ["can't be read", UNREADABLE],
  ["is gone", LOST],
  ["is not the database's", WRONG],
  ["is gone, though the database is known to be encrypted", { ...LOST, encrypted: true }],
] as const) {
  test(`a key that ${name} is explained, and no new one is made`, async ({ page }) => {
    await openOn(page, phone);
    const screen = page.locator("#standalone-screen");
    await expect(screen.getByRole("heading", { name: "Hearth can't unlock its records" })).toBeVisible();
    await expect(page.locator("#standalone-status")).toBeHidden();
    await expect(screen).toContainText("Restart your phone, then open Hearth again.");
    await expect(screen).toContainText("Deleting Hearth deletes what is on this phone.");
    await expect(screen).not.toContainText(/Keystore|unknown|not a database/);
    expect((await harness(page)).calls).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    expect(await tooSmallHitAreas(page)).toEqual([]);

    // The key can be readable again, such as once the phone is unlocked.
    await page.evaluate((working) => Object.assign((window as unknown as { __keyTest: { phone: object } }).__keyTest, { phone: working }), WORKING);
    await screen.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator("#view-title")).toHaveText("Dashboard");
    await expect(screen.getByRole("heading", { name: "Hearth can't unlock its records" })).toHaveCount(0);
    expect(await keysMade(page)).toBe(0);
  });
}

test("a new phone gets a key, and so does a database that isn't encrypted yet", async ({ page }) => {
  await openOn(page, { stored: false, exists: false, encrypted: "rejects", opens: true });
  await expect(page.locator("#view-title")).toHaveText("Dashboard");
  expect(await harness(page)).toMatchObject({ modes: ["secret"] });
  expect(await keysMade(page)).toBe(1);

  const second = await page.context().newPage();
  await openOn(second, { stored: false, exists: true, encrypted: false, opens: true });
  await expect(second.locator("#view-title")).toHaveText("Dashboard");
  expect(await harness(second)).toMatchObject({ modes: ["encryption"] });
  expect(await keysMade(second)).toBe(1);
});

// The check opens the file a second time, so it alone doesn't prove the key wrong.
test("a database that opens is used, whatever the check said", async ({ page }) => {
  await openOn(page, { ...WORKING, encrypted: "rejects" });
  await expect(page.locator("#view-title")).toHaveText("Dashboard");
  expect(await harness(page)).toMatchObject({ modes: ["secret"] });
  expect(await keysMade(page)).toBe(0);
});

test("another failure to open isn't blamed on the key", async ({ page }) => {
  await openOn(page, { ...WORKING, opens: false });
  await expect(page.locator("#standalone-screen")).toContainText("file is not a database");
  await expect(page.getByRole("heading", { name: "Hearth can't unlock its records" })).toHaveCount(0);
});
