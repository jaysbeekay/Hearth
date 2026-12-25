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
  // #938 — the way out doesn't say "Cancel" in a dialog about cancelling.
  await expect(page.getByRole("alertdialog").getByRole("button", { name: "Keep contract", exact: true })).toBeVisible();
  await expect(page.getByRole("alertdialog").getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
  // #997: red is for deleting. A status change gets the plain primary button.
  const confirmCancel = page.getByRole("alertdialog").getByRole("button", { name: "Mark as cancelled" });
  await expect(confirmCancel).toHaveClass(/(^|\s)bg-accent(\s|$)/);
  await confirmCancel.click();
  // Not the generic "Removed.": nothing was deleted.
  await expect(page.getByText("Contract cancelled.")).toBeVisible();
  await expect(page.getByText("Cancelled", { exact: true }).first()).toBeVisible();
  // #996: the menu the action was chosen from closes once it is confirmed,
  // and focus goes back to its button.
  const moreActions = page.getByRole("button", { name: "More actions", exact: true });
  await expect(moreActions).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("dialog", { name: "More actions", exact: true })).toHaveCount(0);
  await expect(moreActions).toBeFocused();

  // Marking it active again doesn't offer "Cancel" either.
  const markActive = async () => {
    await page.reload();
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("dialog", { name: "More actions", exact: true }).getByRole("button", { name: "Mark as active", exact: true }).first().click();
    return page.getByRole("alertdialog");
  };
  let reactivate = await markActive();
  await expect(reactivate.getByRole("button", { name: "Cancel", exact: true })).toHaveCount(0);
  await reactivate.getByRole("button", { name: "Keep cancelled", exact: true }).click();
  await expect(reactivate).toHaveCount(0);
  // #996: backing out leaves the menu as it was.
  await expect(moreActions).toHaveAttribute("aria-expanded", "true");

  reactivate = await markActive();
  // #997 again: so does putting it back.
  const confirmActive = reactivate.getByRole("button", { name: "Mark as active", exact: true });
  await expect(confirmActive).toHaveClass(/(^|\s)bg-accent(\s|$)/);
  await expect(confirmActive).not.toHaveClass(/(^|\s)bg-danger(\s|$)/);
  await confirmActive.click();
  await expect(page.getByText("Contract reactivated.")).toBeVisible();
});

test("#938: stopping tenancy tracking doesn't toast \"Removed.\"", async ({ page }) => {
  const id = `ux938-${Date.now()}`;
  const db = openTestDb();
  try {
    const { rows } = await db.execute("SELECT id FROM users LIMIT 1");
    await db.execute({
      sql: "INSERT INTO properties (id, label, isRented, createdById, updatedAt) VALUES (?, ?, 1, ?, ?)",
      args: [id, `Tenancy Toast Property ${id}`, String(rows[0].id), new Date().toISOString().replace("Z", "+00:00")],
    });
    await page.goto(`/home/${id}/rental`);
    await page.getByRole("button", { name: "Stop tracking tenancy" }).click();
    // #997: nothing is deleted, so this isn't the red button either.
    const confirmStop = page.getByRole("alertdialog").getByRole("button", { name: "Stop tracking tenancy" });
    await expect(confirmStop).toHaveClass(/(^|\s)bg-accent(\s|$)/);
    await confirmStop.click();
    await expect(page.getByText("Stopped tracking tenancy.")).toBeVisible();
  } finally {
    await db.execute({ sql: "DELETE FROM properties WHERE id = ?", args: [id] });
    db.close();
  }
});

test("#371: deleting a contract from its page can be undone", async ({ page }) => {
  const title = `Undo Delete Contract ${Date.now()}`;
  const path = await createContract(page, title);

  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("dialog", { name: "More actions", exact: true }).getByRole("button", { name: "Delete" }).first().click();
  // #997: a delete keeps the red confirm button.
  const confirmDelete = page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true });
  await expect(confirmDelete).toHaveClass(/(^|\s)bg-danger(\s|$)/);
  await confirmDelete.click();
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

test.describe("#996 on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the More actions sheet closes after a confirmed status change", async ({ page }) => {
    await createContract(page, `Status Sheet Contract ${Date.now()}`);

    const moreActions = page.getByRole("button", { name: "More actions", exact: true });
    await moreActions.click();
    const sheet = page.getByRole("dialog", { name: "More actions", exact: true });
    await sheet.getByRole("button", { name: "Mark as cancelled", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Mark as cancelled" }).click();

    await expect(page.getByText("Contract cancelled.")).toBeVisible();
    await expect(sheet).toHaveCount(0);
    await expect(moreActions).toHaveAttribute("aria-expanded", "false");
    await expect(moreActions).toBeFocused();
  });
});
