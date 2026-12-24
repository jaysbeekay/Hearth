import { test, expect } from "@playwright/test";
import { createClient, type Client } from "@libsql/client";
import { ADMIN_AUTH_FILE, DATABASE_URL, MEMBER_AUTH_FILE, MEMBER_EMAIL } from "../env";
import { turnWebhooksOff } from "../webhooks";

// #811: an empty dashboard offers everyday tasks, starting with car insurance.
// The suite shares one household, so its Contracts and Warranties are hidden
// for this spec (soft-deleted with a date nothing else uses) and then restored.
const HIDDEN = "2099-01-01T00:00:00.000+00:00";
const TASKS = ["Track car insurance", "Track a warranty", "Track a contract"];

let db: Client;
let memberRole: string;
let vehiclesEnabled: number;
let restoreWebhooks = async () => {};

test.beforeAll(async () => {
  db = createClient({ url: DATABASE_URL });
  const member = await db.execute({ sql: "SELECT role FROM users WHERE email = ?", args: [MEMBER_EMAIL] });
  memberRole = String(member.rows[0].role);
  const vehicles = await db.execute("SELECT enabled FROM module_enablements WHERE key = 'VEHICLES'");
  vehiclesEnabled = Number(vehicles.rows[0].enabled);
  // With a Reminder channel every step is done, and the card only says so.
  restoreWebhooks = await turnWebhooksOff(db);
  for (const table of ["contracts", "products"]) {
    await db.execute({ sql: `UPDATE ${table} SET deletedAt = ? WHERE deletedAt IS NULL`, args: [HIDDEN] });
  }
});

test.afterAll(async () => {
  for (const table of ["contracts", "products"]) {
    await db.execute({ sql: `UPDATE ${table} SET deletedAt = NULL WHERE deletedAt = ?`, args: [HIDDEN] });
  }
  await db.execute({ sql: "UPDATE users SET role = ? WHERE email = ?", args: [memberRole, MEMBER_EMAIL] });
  await db.execute({ sql: "UPDATE module_enablements SET enabled = ? WHERE key = 'VEHICLES'", args: [vehiclesEnabled] });
  await restoreWebhooks();
  db.close();
});

test.describe("someone who can add records", () => {
  test.use({ storageState: ADMIN_AUTH_FILE });

  test("each task opens its form, with the category chosen for car insurance", async ({ page }) => {
    await page.goto("/dashboard");
    const card = page.locator("section", { has: page.getByRole("heading", { name: "Add your first document" }) });
    // Upload stays first; the general "Add a record manually" and the module buttons are gone.
    await expect(card.locator("div > a")).toHaveText(["Upload a document", ...TASKS]);

    for (const [task, heading, category] of [
      ["Track car insurance", "Add a contract", "CAR_INSURANCE"],
      ["Track a warranty", "Add a warranty", null],
      ["Track a contract", "Add a contract", ""],
    ] as const) {
      await page.goto("/dashboard");
      await card.getByRole("link", { name: task, exact: true }).click();
      await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
      if (category !== null) await expect(page.locator("#category")).toHaveValue(category);
    }
  });

  test("the tasks fit a 320px phone", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/dashboard");
    for (const name of TASKS) await expect(page.getByRole("link", { name, exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  });

  test("with Vehicles off, car insurance has no vehicle field and no prompt to turn it on", async ({ page }) => {
    await db.execute("UPDATE module_enablements SET enabled = 0 WHERE key = 'VEHICLES'");
    await page.goto("/dashboard");
    await page.getByRole("link", { name: "Track car insurance", exact: true }).click();
    await expect(page.locator("#category")).toHaveValue("CAR_INSURANCE");
    await expect(page.locator('main [name="vehicleId"]')).toHaveCount(0);
    await expect(page.locator("main")).not.toContainText("No vehicles yet");
    await expect(page.locator('main a[href^="/vehicles"], main a[href^="/settings"]')).toHaveCount(0);
  });
});

test.describe("a read-only member", () => {
  test.use({ storageState: MEMBER_AUTH_FILE });

  test("isn't offered the tasks", async ({ page }) => {
    await db.execute({ sql: "UPDATE users SET role = 'READONLY' WHERE email = ?", args: [MEMBER_EMAIL] });
    await page.goto("/dashboard");
    await expect(page.getByText("Nothing has been added yet.")).toBeVisible();
    for (const name of [...TASKS, "Upload a document"]) await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
  });
});
