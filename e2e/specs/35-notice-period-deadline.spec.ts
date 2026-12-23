import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";
import { openFormSections } from "../formSections";

// #351 — a contract with a notice period counts down to the last day to give
// notice, not to its end date.

test.use({ storageState: ADMIN_AUTH_FILE });

/** A Due policy label such as "Cancel by 4 Nov" or "Ends 3 Dec 2027". */
const DAY_LABEL = (verb: string) => new RegExp(`^${verb} \\d{1,2} [A-Z][a-z]{2}( \\d{4})?$`);

function isoInDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

test("an auto-renewing contract with a notice period counts down to the notice deadline", async ({ page }) => {
  const title = `Notice Period Contract ${Date.now()}`;
  await page.goto("/contracts/new");
  await page.locator("#title").fill(title);
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Notice Provider");
  await page.locator("#endDate").fill(isoInDays(40));
  await page.selectOption("#renewalType", "AUTO_RENEW");
  await page.locator("#noticePeriodDays").fill("30");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);

  // #384 — the banner shows the Due policy's label for the notice deadline;
  // #405 — the header badge would only repeat it, so it's hidden.
  await expect(page.getByText(/^Cancel by .+ — 10 days left\.$/)).toBeVisible();
  await expect(page.getByText(DAY_LABEL("Cancel by"))).toHaveCount(0);
  await expect(page.getByText(/30 days · give notice by /)).toBeVisible();

  await page.goto("/contracts?due=soon");
  await expect(page.getByText(title)).toBeVisible();

  await page.goto("/calendar");
  await expect(page.getByText("Last day to give notice · Notice Provider")).toBeVisible();
});

test("a fixed-term contract ignores its notice period", async ({ page }) => {
  await page.goto("/contracts/new");
  await page.locator("#title").fill(`Fixed Term Contract ${Date.now()}`);
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Fixed Provider");
  await page.locator("#endDate").fill(isoInDays(40));
  await page.selectOption("#renewalType", "FIXED_TERM");
  await page.locator("#noticePeriodDays").fill("30");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);

  await expect(page.getByText(DAY_LABEL("Ends"))).toBeVisible();
  await expect(page.getByText(/give notice/i)).toHaveCount(0);
});

// #806 — with no notice period an auto-renewing contract gets no Reminders:
// the form says so as you choose, and the record says why.
// #893 — the notice deadline counts back from the end date, so an
// auto-renewing Contract needs both.
test("an auto-renewing contract is asked for whichever of its end date and notice period is missing", async ({ page }) => {
  const intro = "This contract renews automatically, so Hearth reminds you before the notice deadline, not the end date.";
  const both = page.getByText(`${intro} Add an end date and a notice period to get reminders.`);
  const noticeOnly = page.getByText(`${intro} Add a notice period to get reminders.`);
  const endOnly = page.getByText("Without an end date, Hearth can't remind you.");
  await page.goto("/contracts/new");
  await openFormSections(page);
  await expect(endOnly).toBeVisible();
  await page.selectOption("#renewalType", "AUTO_RENEW");
  await expect(both).toBeVisible();
  await expect(endOnly).toHaveCount(0);
  await expect(page.locator("#noticePeriodDays")).toHaveAccessibleDescription(/Add an end date and a notice period/);
  await page.locator("#noticePeriodDays").fill("30");
  await expect(both).toHaveCount(0);
  await expect(endOnly).toBeVisible();
  await page.locator("#endDate").fill(isoInDays(41));
  await expect(endOnly).toHaveCount(0);
  await page.locator("#noticePeriodDays").fill("0");
  await expect(noticeOnly).toBeVisible();
  await page.locator("#endDate").fill("");
  await expect(both).toBeVisible();
  await expect(noticeOnly).toHaveCount(0);

  // The same on a saved one, before anything is changed.
  await page.locator("#title").fill(`Undated Auto Contract ${Date.now()}`);
  await page.locator("#category").selectOption("OTHER");
  await page.locator("#provider").fill("Quiet Provider");
  await page.locator("#noticePeriodDays").fill("30");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
  await page.goto(`${page.url()}/edit`);
  await openFormSections(page);
  await expect(endOnly).toBeVisible();
  await expect(both).toHaveCount(0);
});

test("an auto-renewing contract with no notice period says why it gets no reminders", async ({ page }) => {
  const note = page.getByText(
    "This contract renews automatically, so Hearth reminds you before the notice deadline, not the end date. Add a notice period to get reminders.",
  );
  await page.goto("/contracts/new");
  await page.locator("#title").fill(`No Notice Contract ${Date.now()}`);
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Quiet Provider");
  await page.locator("#endDate").fill(isoInDays(41));
  await expect(note).toHaveCount(0);
  await page.selectOption("#renewalType", "AUTO_RENEW");
  await expect(note).toBeVisible();
  await expect(page.locator("#noticePeriodDays")).toHaveAccessibleDescription(/^This contract renews automatically/);
  await page.locator("#noticePeriodDays").fill("30");
  await expect(note).toHaveCount(0);
  await page.locator("#noticePeriodDays").fill("0");
  await expect(note).toBeVisible();
  await page.selectOption("#renewalType", "MANUAL_RENEWAL");
  await expect(note).toHaveCount(0);
  await page.selectOption("#renewalType", "AUTO_RENEW");
  await page.locator("#noticePeriodDays").fill("");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);

  const reason = page.getByText("No reminders: this contract renews automatically and has no notice period.");
  await expect(reason).toBeVisible();
  await page.getByRole("link", { name: "Add notice period" }).click();
  await page.waitForURL(/\/edit#noticePeriodDays$/);
  await expect(note).toBeVisible();
  await page.locator("#noticePeriodDays").fill("30");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/[^/]+$/);
  await expect(page.getByText(/^Next reminder /)).toBeVisible();
  await expect(reason).toHaveCount(0);
});
