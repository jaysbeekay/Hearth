import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@libsql/client";
import { openFormSections } from "../formSections";
import { ADMIN_AUTH_FILE, DATABASE_URL, MEMBER_EMAIL, MEMBER_PASSWORD } from "../env";

// #796 — Phone reminders are scheduled on the phone and the server isn't
// told, so only the phone app can say they're on, and only to the member who
// turned them on. #793 — every member is offered Turn on reminders.
test.use({ storageState: ADMIN_AUTH_FILE });

// Earlier specs leave webhooks behind, and one is enough for the household's
// Reminders to count as set up. They're off while this file runs.
const db = createClient({ url: DATABASE_URL });
let webhookIds: string[] = [];
test.beforeAll(async () => {
  await db.execute("PRAGMA busy_timeout = 5000");
  webhookIds = (await db.execute("SELECT id FROM webhook_endpoints WHERE enabled = 1")).rows.map((row) => String(row.id));
  await db.execute("UPDATE webhook_endpoints SET enabled = 0");
});
test.afterAll(async () => {
  for (const id of webhookIds) await db.execute({ sql: "UPDATE webhook_endpoints SET enabled = 1 WHERE id = ?", args: [id] });
  db.close();
});

/**
 * Makes the page believe it runs in the phone app, with a notifications plugin
 * that says yes, or what setPermission last chose.
 */
async function stubPhoneApp(page: Page) {
  await page.addInitScript(() => {
    const promise = ["checkPermissions", "requestPermissions", "createChannel", "getPending", "schedule", "cancel"];
    Object.assign(window, {
      CapacitorCustomPlatform: { name: "ios", plugins: {} },
      Capacitor: {
        PluginHeaders: [
          {
            name: "LocalNotifications",
            methods: [
              ...promise.map((name) => ({ name, rtype: "promise" })),
              { name: "addListener", rtype: "callback" },
              { name: "removeListener", rtype: "callback" },
            ],
          },
        ],
        nativePromise: async (_plugin: string, method: string) =>
{
          if (!method.endsWith("Permissions")) return { notifications: [] };
          const display = sessionStorage.getItem("e2e-permission") ?? "granted";
          if (display === "error") throw new Error("No answer");
          return { display };
        },
        nativeCallback: () => "listener",
      },
    });
  });
}

/** Changes Hearth's notifications in the phone's Settings, then comes back to the app. */
async function setPermission(page: Page, display: string) {
  await page.evaluate((value) => {
    sessionStorage.setItem("e2e-permission", value);
    document.dispatchEvent(new Event("visibilitychange"));
  }, display);
}

const nudge = (page: Page) => page.locator("li", { hasText: "Household reminders aren't set up" });

async function addContract(page: Page): Promise<string> {
  await page.goto("/contracts/new");
  await page.locator("#title").fill(`Phone Reminder Contract ${Date.now()}`);
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Phone Provider");
  await page.locator("#endDate").fill(new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10));
  await page.locator('form:has(#title) button[type="submit"]').click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
  return page.url();
}

test("the phone app says On for this phone, only to the member who turned Phone reminders on", async ({ browser }) => {
  const context = await browser.newContext({ storageState: ADMIN_AUTH_FILE });
  const page = await context.newPage();
  await stubPhoneApp(page);
  const contractUrl = await addContract(page);
  const undelivered = page.getByText("Reminders can't be delivered yet.");
  const onHere = page.getByText("On for this phone", { exact: true });
  await expect(undelivered).toBeVisible();

  await page.goto("/reminders");
  await page.getByRole("button", { name: "Notify this phone" }).click();
  await expect(page.getByTestId("device-reminders")).toContainText("Reminders are on for this phone");
  // The household's own state is unchanged by it.
  await expect(undelivered).toBeVisible();

  await page.goto(contractUrl);
  await expect(onHere.first()).toBeVisible();
  await expect(undelivered).toHaveCount(0);
  // The card's details agree with its first line.
  await page.getByText("Details", { exact: true }).click();
  const details = page.locator("details", { hasText: "Delivery channel" });
  await expect(details.locator("dt", { hasText: "Delivery channel" }).locator("+ dd")).toHaveText("This phone");
  await expect(details.locator("dt", { hasText: "Delivery status" }).locator("+ dd")).toHaveText("On for this phone");
  await expect(details).not.toContainText("None configured");
  await page.goto("/dashboard");
  await expect(nudge(page)).toBeVisible();
  await expect(nudge(page).getByText("On for this phone", { exact: true })).toBeVisible();
  await expect(nudge(page).getByText("Not configured", { exact: true })).toHaveCount(0);

  // Another member signs in on the same phone.
  const saved = await page.evaluate(() => localStorage.getItem("hearth.deviceReminders.user"));
  expect(saved).toBeTruthy();
  await context.clearCookies();
  await page.goto("/login");
  await page.locator("#email").fill(MEMBER_EMAIL);
  await page.locator("#password").fill(MEMBER_PASSWORD);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL(/\/dashboard/);
  await expect(nudge(page).getByText("Not configured", { exact: true })).toBeVisible();
  await expect(onHere).toHaveCount(0);
  // #793 — and is offered the same way to turn them on.
  await expect(nudge(page).getByRole("link", { name: "Turn on reminders" })).toHaveAttribute("href", "/reminders");
  await page.goto(contractUrl);
  await expect(undelivered).toBeVisible();
  await expect(onHere).toHaveCount(0);
  await context.close();
});

test("turning Phone reminders off brings the message back, and a browser never says On for this phone", async ({ page }) => {
  const contractUrl = await addContract(page);
  const onHere = page.getByText("On for this phone", { exact: true });
  const userId = await page.evaluate(async () => {
    const session = (await (await fetch("/api/auth/session")).json()) as { user: { id: string } };
    return session.user.id;
  });
  // In a browser the phone's saved state changes nothing, even if it's there.
  await page.evaluate((id) => localStorage.setItem("hearth.deviceReminders.user", id), userId);
  await page.reload();
  await expect(page.getByText("Reminders can't be delivered yet.")).toBeVisible();
  await expect(page.locator("details", { hasText: "Delivery channel" })).toContainText("None configured");
  await expect(onHere).toHaveCount(0);

  await stubPhoneApp(page);
  await page.reload();
  await expect(onHere.first()).toBeVisible();
  await page.goto("/reminders");
  await page.getByTestId("device-reminders").getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByTestId("device-reminders")).toContainText("Reminders are off for this phone.");
  await page.goto(contractUrl);
  await expect(page.getByText("Reminders can't be delivered yet.")).toBeVisible();
  await expect(onHere).toHaveCount(0);
});

test("the phone app says when notifications are off in the phone's Settings, and when they're back (#898)", async ({ page }) => {
  await stubPhoneApp(page);
  const contractUrl = await addContract(page);
  const device = page.getByTestId("device-reminders");
  const off = page.getByText("Notifications are off for Hearth. Turn them on in the phone's Settings.", { exact: true });
  await page.goto("/reminders");
  await device.getByRole("button", { name: "Notify this phone" }).click();
  await expect(device).toContainText("Reminders are on for this phone");

  // Android answers "prompt" once the permission is taken away in Settings.
  for (const display of ["denied", "prompt"]) {
    await setPermission(page, display);
    await expect(off).toBeVisible();
    await expect(device).not.toContainText("Reminders are on for this phone");
    await expect(device.getByRole("button")).toHaveText(["Turn off"]);
    await setPermission(page, "granted");
    await expect(device).toContainText("Reminders are on for this phone");
    await expect(off).toHaveCount(0);
  }
  // A check that fails doesn't say they're off.
  await setPermission(page, "denied");
  await expect(off).toBeVisible();
  await setPermission(page, "error");
  await expect(device).toContainText("Reminders are on for this phone");

  // Record pages and the dashboard agree, on opening and on coming back.
  await setPermission(page, "denied");
  await page.goto(contractUrl);
  await expect(off).toBeVisible();
  await expect(page.getByText("On for this phone", { exact: true })).toHaveCount(0);
  await page.getByText("Details", { exact: true }).click();
  await expect(page.locator("dt", { hasText: "Delivery status" }).locator("+ dd")).toHaveText("Off in the phone's Settings");
  await setPermission(page, "granted");
  await expect(page.getByText("On for this phone", { exact: true }).first()).toBeVisible();
  await expect(off).toHaveCount(0);
  await page.goto("/dashboard");
  await expect(nudge(page).getByText("On for this phone", { exact: true })).toBeVisible();
  await setPermission(page, "denied");
  await expect(nudge(page).getByText("Off in the phone's Settings", { exact: true })).toBeVisible();
});

test("a browser notices when its notifications are blocked while Hearth is open (#898)", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => sessionStorage.getItem("e2e-permission") ?? "granted" });
  });
  await page.goto("/reminders");
  const device = page.getByTestId("push-device");
  const blocked = device.getByText("Notifications are blocked for this site.", { exact: false });
  await expect(device).toContainText("Push needs the app's service worker");
  await setPermission(page, "denied");
  await expect(blocked).toBeVisible();
  await setPermission(page, "granted");
  await expect(blocked).toHaveCount(0);
});

test("Turn on reminders lists its options without numbers and says what ntfy is", async ({ page }) => {
  await page.goto("/reminders");
  const main = page.locator("main");
  for (const name of ["Notify this device", "Email", "ntfy"]) {
    const option = main.locator("section").filter({ has: page.getByRole("heading", { name, exact: true }) });
    await expect(option).toHaveCount(1);
    await expect(option.getByText(/^[123]$/)).toHaveCount(0);
  }
  await expect(main.getByRole("heading", { level: 2 })).toHaveText(["Notify this device", "Email", "ntfy", "Reminders"]);
  await expect(main).toContainText("A free notification app.");
  await expect(main.getByRole("link", { name: "Reminders & channels" }).first()).toBeVisible();
});
