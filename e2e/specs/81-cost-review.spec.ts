import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";
import { householdDayIn } from "../dates";
import { openTestDb } from "../db";
import { openFormSections } from "../formSections";

// #243 — Cost review (ADR 0005): a Contract that renews automatically, has a
// cost and has no notice deadline comes up in Needs attention every few
// months, with what it costs a year, until someone says it's still needed or
// cancels it. An admin sets how often, or switches Cost reviews off.

test.use({ storageState: ADMIN_AUTH_FILE });

const SETTING_KEYS = ["costReview.months", "costReview.since"];
let before: { key: string; value: string }[] = [];

// Cost reviews count from the day they were switched on, which for this
// database is today. Move that back a year so a Contract can be past its
// review day, and put the setting back afterwards for the specs that follow.
test.beforeAll(async () => {
  const db = openTestDb();
  try {
    const rows = await db.execute({ sql: "SELECT key, value FROM app_settings WHERE key IN (?, ?)", args: SETTING_KEYS });
    before = rows.rows.map((r) => ({ key: String(r.key), value: String(r.value) }));
    await db.execute({ sql: "DELETE FROM app_settings WHERE key IN (?, ?)", args: SETTING_KEYS });
    await db.execute({
      sql: "INSERT INTO app_settings (key, value, updatedAt) VALUES ('costReview.since', ?, CURRENT_TIMESTAMP)",
      args: [householdDayIn(-365)],
    });
  } finally {
    db.close();
  }
});

test.afterAll(async () => {
  const db = openTestDb();
  try {
    await db.execute({ sql: "DELETE FROM app_settings WHERE key IN (?, ?)", args: SETTING_KEYS });
    for (const { key, value } of before) {
      await db.execute({
        sql: "INSERT INTO app_settings (key, value, updatedAt) VALUES (?, ?, CURRENT_TIMESTAMP)",
        args: [key, value],
      });
    }
  } finally {
    db.close();
  }
});

/** An auto-renewing Contract with a monthly cost and no end date, started eight months ago. */
async function createSubscription(page: Page, title: string) {
  await page.goto("/contracts/new");
  await page.locator("#title").fill(title);
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Review Provider");
  await page.locator("#cost").fill("20");
  await page.locator("#billingFrequency").selectOption("MONTHLY");
  await page.locator("#startDate").fill(householdDayIn(-240));
  await page.selectOption("#renewalType", "AUTO_RENEW");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
  return page.url();
}

test("a Contract past its Cost review is in Needs attention until it's marked still needed", async ({ page }) => {
  const title = `Cost Review ${Date.now()}`;
  const contractUrl = await createSubscription(page, title);

  // Its own page says so, and has no "Last reviewed" yet.
  await expect(page.locator("#main").getByText(/Cost review overdue by \d+ days/).first()).toBeVisible();
  await expect(page.getByText(/^Last reviewed /)).toHaveCount(0);
  // #675 — a Cost review sends Reminders, so the page has a Reminders card for it.
  await expect(page.getByRole("heading", { name: "Reminders", exact: true })).toBeVisible();

  // Needs attention: what it costs a year, and the two answers.
  await page.goto("/dashboard");
  const row = page.locator("li", { hasText: title });
  await expect(row.getByText(/Cost review overdue by \d+ days/)).toBeVisible();
  await expect(row.getByText(/Review Provider · \D*240\.00 a year/)).toBeVisible();

  // A slip can be taken back from the toast.
  await row.getByRole("button", { name: `Still needed: ${title}` }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("status").getByText("Cost review is due again.")).toBeVisible();
  await expect(row).toHaveCount(1);

  await row.getByRole("button", { name: `Still needed: ${title}` }).click();
  await expect(page.getByRole("status").getByText("Marked as still needed.")).toBeVisible();
  await expect(row).toHaveCount(0);

  // The Contract's page records who reviewed it, and the review is no longer due.
  await page.goto(contractUrl);
  await expect(page.getByText(/^Last reviewed .+ by .+/)).toBeVisible();
  await expect(page.getByText(/Cost review overdue/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: `Still needed: ${title}` })).toHaveCount(0);
});

test("an admin can switch Cost reviews off, which takes them all away", async ({ page }) => {
  const title = `Cost Review Off ${Date.now()}`;
  const contractUrl = await createSubscription(page, title);
  await page.goto("/dashboard");
  await expect(page.locator("li", { hasText: title })).toHaveCount(1);

  await page.goto("/settings/reminders");
  const interval = page.getByLabel("Review recurring costs every");
  await expect(interval).toHaveValue("6");
  await interval.selectOption("off");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status").getByText("Cost reviews switched off.")).toBeVisible();
  // The choice is still there on a fresh load.
  await page.reload();
  await expect(page.getByLabel("Review recurring costs every")).toHaveValue("off");

  await page.goto("/dashboard");
  await expect(page.locator("li", { hasText: title })).toHaveCount(0);
  await page.goto(contractUrl);
  await expect(page.getByText(/Cost review/)).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Reminders", exact: true })).toHaveCount(0);
});
