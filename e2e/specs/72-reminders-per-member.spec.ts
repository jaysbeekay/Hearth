import { test, expect, type Browser } from "@playwright/test";
import { createClient } from "@libsql/client";
import { openFormSections } from "../formSections";
import { ADMIN_AUTH_FILE, DATABASE_URL, MEMBER_AUTH_FILE, MEMBER_EMAIL } from "../env";

// #800 — one member's push reaches only that member, so it doesn't tell
// anyone else that Reminders are set up.

// Earlier specs leave webhooks behind, and one counts for everyone. They're
// off while this file runs.
const db = createClient({ url: DATABASE_URL });
const DEVICE = "e2e-800-device";
let webhookIds: string[] = [];
test.beforeAll(async () => {
  await db.execute("PRAGMA busy_timeout = 5000");
  webhookIds = (await db.execute("SELECT id FROM webhook_endpoints WHERE enabled = 1")).rows.map((row) => String(row.id));
  await db.execute("UPDATE webhook_endpoints SET enabled = 0");
  await db.execute({
    sql: `INSERT INTO push_subscriptions (id, userId, endpoint, p256dh, auth)
          SELECT ?, id, 'https://push.invalid/e2e-800', 'k', 'a' FROM users WHERE email = ?`,
    args: [DEVICE, MEMBER_EMAIL],
  });
});
test.afterAll(async () => {
  await db.execute({ sql: "DELETE FROM push_subscriptions WHERE id = ?", args: [DEVICE] });
  for (const id of webhookIds) await db.execute({ sql: "UPDATE webhook_endpoints SET enabled = 1 WHERE id = ?", args: [id] });
  db.close();
});

const OTHERS = "Other members get reminders, but you don't yet.";

async function pageFor(browser: Browser, storageState: string) {
  const context = await browser.newContext({ storageState });
  return { context, page: await context.newPage() };
}

test("a member's push doesn't clear the reminder warning for an admin without one", async ({ browser }) => {
  const admin = await pageFor(browser, ADMIN_AUTH_FILE);
  const { page } = admin;
  await page.goto("/contracts/new");
  await page.locator("#title").fill("Reminders Per Member Contract");
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Per Member Provider");
  await page.locator("#endDate").fill(new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10));
  await page.locator('form:has(#title) button[type="submit"]').click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
  const contractUrl = page.url();

  const warning = page.getByText(OTHERS);
  await expect(warning).toBeVisible();
  await expect(warning.getByRole("link", { name: "Turn on reminders" })).toHaveAttribute("href", "/reminders");
  await page.goto("/dashboard");
  const nudge = page.locator("li", { hasText: "You don't get reminders yet" });
  await expect(nudge.getByText("Not set up for you", { exact: true })).toBeVisible();
  for (const path of ["/reminders", "/settings/reminders"]) {
    await page.goto(path);
    await expect(warning).toBeVisible();
  }
  await admin.context.close();

  // The member whose device it is isn't warned.
  const member = await pageFor(browser, MEMBER_AUTH_FILE);
  await member.page.goto(contractUrl);
  await expect(member.page.getByText(/^Next reminder .* by push/)).toBeVisible();
  await expect(member.page.getByText(OTHERS)).toHaveCount(0);
  await member.page.goto("/reminders");
  await expect(member.page.getByText("1 device", { exact: true })).toBeVisible();
  await expect(member.page.getByText(OTHERS)).toHaveCount(0);
  await member.context.close();
});
