import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE, BASE_URL } from "../env";
import { openTestDb } from "../db";

// Regression coverage for the October 2026 UX-review quick wins (#368,
// #370, #371). #352's reminder content is unit-tested
// (tests/unit/reminderContent.test.ts) and its webhook link is asserted in
// 19-notifications.

test.use({ storageState: ADMIN_AUTH_FILE });

async function createContract(page: Page, title: string): Promise<string> {
  await page.goto("/contracts/new");
  await page.locator("#title").fill(title);
  await page.locator("#category").selectOption("OTHER");
  await page.locator("#provider").fill("Quick Wins Provider");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
  return new URL(page.url()).pathname;
}

test("#368: a calendar feed can be created from Upcoming", async ({ page }) => {
  await page.goto("/calendar");
  await page.getByRole("button", { name: "Subscribe in your calendar" }).click();

  const dialog = page.getByRole("dialog", { name: "Calendar feed" });
  await expect(dialog).toBeVisible();
  // The e2e server's APP_URL is localhost (#768 review): the feed is offered,
  // with a warning that other devices can't open it.
  await expect(dialog.getByText("only a calendar app on the computer running Hearth")).toBeVisible();
  await dialog.getByRole("button", { name: /Create calendar feed|Generate new URL/ }).click();

  const feedUrl = dialog.locator("input[readonly]");
  await expect(feedUrl).toHaveValue(/\/api\/ical\?token=/);
  expect((await feedUrl.inputValue()).startsWith(`${BASE_URL}/api/ical?token=`)).toBe(true);
  const webcal = dialog.getByRole("link", { name: "Open in your calendar app" });
  await expect(webcal).toHaveAttribute("href", /^webcal:\/\/localhost:\d+\/api\/ical\?token=/);

  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toHaveCount(0);
});

test("#370: contract status lives in the overflow menu, not the header", async ({ page }) => {
  await createContract(page, `Status Menu Contract ${Date.now()}`);

  const header = page.locator("main h1").locator("xpath=../..");
  await expect(header.getByRole("button", { name: "Mark as cancelled", exact: true })).toHaveCount(0);

  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("dialog", { name: "More actions", exact: true }).getByRole("button", { name: "Mark as cancelled", exact: true }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Mark as cancelled" }).click();
  await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();
});

test("#938: the mark-as-cancelled dialogs don't offer a second \"Cancel\"", async ({ page }) => {
  const id = `ux938-${Date.now()}`;
  const title = `Dismiss Label Contract ${id}`;
  const db = openTestDb();
  try {
    const { rows } = await db.execute("SELECT id FROM users LIMIT 1");
    const now = new Date().toISOString().replace("Z", "+00:00");
    const ended = new Date(Date.now() - 40 * 86_400_000).toISOString().replace(/T.*/, "T00:00:00.000+00:00");
    await db.execute({
      sql: `INSERT INTO contracts (id, title, category, provider, endDate, renewalType, createdById, updatedAt)
            VALUES (?, ?, 'OTHER', 'Quick Wins Provider', ?, 'MANUAL_RENEWAL', ?, ?)`,
      args: [id, title, ended, String(rows[0].id), now],
    });

    // Dashboard Due row: "Mark cancelled", and its dialog dismisses with
    // "Keep contract".
    await page.goto("/dashboard");
    await page.getByRole("button", { name: `Mark cancelled: ${title}` }).click();
    const fromDashboard = page.getByRole("alertdialog");
    await expect(fromDashboard.getByRole("button", { name: "Mark as cancelled" })).toBeVisible();
    await expect(fromDashboard.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
    await fromDashboard.getByRole("button", { name: "Keep contract" }).click();
    await expect(fromDashboard).toHaveCount(0);

    // The contract's own Due banner shares the wording.
    await page.goto(`/contracts/${id}`);
    await page.getByRole("button", { name: "Not renewing? Mark as cancelled" }).click();
    const fromBanner = page.getByRole("alertdialog");
    await expect(fromBanner.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
    await fromBanner.getByRole("button", { name: "Mark as cancelled" }).click();
    // Not the generic "Removed." toast: nothing was deleted.
    await expect(page.getByText("Contract cancelled.")).toBeVisible();
    await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();

    // Marking it active again dismisses with "Keep cancelled".
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("dialog", { name: "More actions", exact: true }).getByRole("button", { name: "Mark as active", exact: true }).first().click();
    const reactivate = page.getByRole("alertdialog");
    await expect(reactivate.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
    await reactivate.getByRole("button", { name: "Keep cancelled" }).click();
    await expect(reactivate).toHaveCount(0);
  } finally {
    await db.execute({ sql: "DELETE FROM contracts WHERE id = ?", args: [id] });
    db.close();
  }
});

test("#371: deleting a contract from its page can be undone", async ({ page }) => {
  const title = `Undo Delete Contract ${Date.now()}`;
  const path = await createContract(page, title);

  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("dialog", { name: "More actions", exact: true }).getByRole("button", { name: "Delete" }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await page.waitForURL(/\/contracts$/);

  await page.getByRole("status").getByRole("button", { name: "Undo" }).click();
  await page.waitForURL((url) => url.pathname === path);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
});

// #819 — Upload's back link returns to the page it was opened from, and
// never leaves the app.
test("Upload's back link returns to the page you came from", async ({ page }) => {
  const back = page.locator("main").getByRole("link", { name: /^Back to / });
  await page.goto("/dashboard");
  await page.locator("main").getByRole("link", { name: "Upload a document" }).first().click();
  await expect(page.getByRole("heading", { name: "Upload documents", level: 1 })).toBeVisible();
  await expect(back).toHaveText("Back to Dashboard");
  await back.click();
  await expect(page).toHaveURL(/\/dashboard$/);

  await page.goto("/import?from=%2Fproducts");
  await expect(back).toHaveText("Back to Warranties");
  await expect(back).toHaveAttribute("href", "/products");

  await page.goto("/import?from=https%3A%2F%2Fevil.example%2Fproducts");
  await expect(back).toHaveText("Back to Documents");
  await expect(back).toHaveAttribute("href", "/documents");
});
