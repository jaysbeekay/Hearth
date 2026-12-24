import { test, expect, type Browser, type Page } from "@playwright/test";
import { createClient } from "@libsql/client";
import { openFormSections } from "../formSections";
import { ADMIN_AUTH_FILE, ADMIN_EMAIL, DATABASE_URL, MEMBER_AUTH_FILE, MEMBER_EMAIL } from "../env";
import { setPermission, stubPhoneApp } from "../phoneApp";
import { turnWebhooksOff } from "../webhooks";

// #800 — one member's push reaches only that member, so it doesn't tell
// anyone else that Reminders are set up.

const db = createClient({ url: DATABASE_URL });
const DEVICE = "e2e-800-device";
let restoreWebhooks = async () => {};
test.beforeAll(async () => {
  await db.execute("PRAGMA busy_timeout = 5000");
  restoreWebhooks = await turnWebhooksOff(db);
  await db.execute({
    sql: `INSERT INTO push_subscriptions (id, userId, endpoint, p256dh, auth)
          SELECT ?, id, 'https://push.invalid/e2e-800', 'k', 'a' FROM users WHERE email = ?`,
    args: [DEVICE, MEMBER_EMAIL],
  });
});
test.afterAll(async () => {
  await db.execute({ sql: "DELETE FROM push_subscriptions WHERE id = ?", args: [DEVICE] });
  await restoreWebhooks();
  db.close();
});

const now = new Date().toISOString();
const SMTP = ["smtp.host", "smtp.invalid", now, "smtp.user", "e2e", now];
const setAdminEmail = (on: 0 | 1) =>
  db.execute({ sql: "UPDATE users SET emailReminders = ? WHERE email = ?", args: [on, ADMIN_EMAIL] });

const OTHERS = "Other members get reminders, but you don't yet.";

async function addContract(page: Page, title: string): Promise<string> {
  await page.goto("/contracts/new");
  await page.locator("#title").fill(title);
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Per Member Provider");
  await page.locator("#endDate").fill(new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10));
  await page.locator('form:has(#title) button[type="submit"]').click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
  return page.url();
}

async function pageFor(browser: Browser, storageState: string) {
  const context = await browser.newContext({ storageState });
  return { context, page: await context.newPage() };
}

test("a member's push doesn't clear the reminder warning for an admin without one", async ({ browser }) => {
  const admin = await pageFor(browser, ADMIN_AUTH_FILE);
  const { page } = admin;
  // Dismissed long ago, when nobody had Reminders: that doesn't cover this row.
  await page.addInitScript(() => localStorage.setItem("hearth:notification-nudge-dismissed", "1"));
  const contractUrl = await addContract(page, "Reminders Per Member Contract");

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

test("a member whose Phone reminders are on isn't told they get none", async ({ browser }) => {
  const { context, page } = await pageFor(browser, ADMIN_AUTH_FILE);
  await stubPhoneApp(page);
  const warning = page.getByText(OTHERS);
  const noReminders = page.locator("li", { hasText: "You don't get reminders yet" });
  const onlyHere = "You get reminders only on this phone";
  await page.goto("/reminders");
  await expect(warning).toBeVisible();
  await page.getByRole("button", { name: "Notify this phone" }).click();
  await expect(page.getByTestId("device-reminders")).toContainText("Reminders are on for this phone");

  for (const path of ["/reminders", "/settings/reminders"]) {
    await page.goto(path);
    await expect(page.getByText(`${onlyHere}.`)).toBeVisible();
    await expect(warning).toHaveCount(0);
  }
  await page.goto("/dashboard");
  await expect(page.locator("li", { hasText: onlyHere }).getByText("On for this phone", { exact: true })).toBeVisible();
  await expect(noReminders).toHaveCount(0);

  // Once the phone's Settings stop them, they get none again.
  await setPermission(page, "denied");
  await expect(noReminders.getByText("Off in the phone's Settings", { exact: true })).toBeVisible();
  await page.goto("/settings/reminders");
  await expect(page.getByText("Notifications are off for Hearth. Turn them on in the phone's Settings.").first()).toBeVisible();
  await expect(page.getByText(`${onlyHere}.`)).toHaveCount(0);
  await context.close();
});

test("a member who turned their reminder emails off isn't warned, only told on Turn on reminders", async ({ browser }) => {
  await setAdminEmail(0);
  const { context, page } = await pageFor(browser, ADMIN_AUTH_FILE);
  try {
    await addContract(page, "Reminders Off Contract");
    await expect(page.getByText(/^Next reminder /)).toBeVisible();
    await expect(page.getByText(OTHERS)).toHaveCount(0);
    await expect(page.getByText(/can't be delivered yet/)).toHaveCount(0);
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
    await expect(page.locator("li", { hasText: /You don't get reminders yet|Household reminders aren't set up/ })).toHaveCount(0);

    await page.goto("/reminders");
    const off = page.getByText("Reminders are off for you.");
    await expect(off).toBeVisible();
    await expect(page.getByText(OTHERS)).toHaveCount(0);
    // The e2e server can't send email, so the way back on is this device.
    await off.getByRole("link", { name: "Turn on" }).click();
    await expect(page).toHaveURL(/\/reminders#notify-this-device$/);
    await expect(page.locator("#notify-this-device")).toBeInViewport();

    // Once the server can send email, it's the switch they turned off.
    await db.execute({ sql: "INSERT INTO app_settings (key, value, updatedAt) VALUES (?, ?, ?), (?, ?, ?)", args: SMTP });
    await page.goto("/reminders");
    await off.getByRole("link", { name: "Turn on" }).click();
    await expect(page.getByRole("checkbox", { name: /email/i })).toBeInViewport();
    await expect(page).toHaveURL(/#emailReminders$/);
  } finally {
    await db.execute("DELETE FROM app_settings WHERE key IN ('smtp.host', 'smtp.user')");
    await setAdminEmail(1);
    await context.close();
  }
});
