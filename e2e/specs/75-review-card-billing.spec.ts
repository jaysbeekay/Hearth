import { test, expect, type Locator } from "@playwright/test";
import { openTestDb } from "../db";
import { ADMIN_AUTH_FILE } from "../env";
import { textPdfBytes } from "../textPdf";

test.use({ storageState: ADMIN_AUTH_FILE });

// #937 — a Contract saved from Upload or the Inbox had no billing frequency
// and was always Manual renewal, and its own page didn't say what was missing.
test.describe("the Contract review card asks for billing frequency and renewal type", () => {
  const db = openTestDb();
  test.afterAll(() => {
    db.close();
  });

  const NOTE = "Without a billing frequency, this cost isn't counted in Spending.";
  const pdf = (name: string) => ({ name: `${name}.pdf`, mimeType: "application/pdf", buffer: textPdfBytes([name]) });

  async function saved(title: string) {
    const { rows } = await db.execute({
      sql: "SELECT id, billingFrequency, renewalType, noticePeriodDays FROM contracts WHERE title = ?",
      args: [title],
    });
    return rows.map((row) => ({ ...row }));
  }

  const autoBadge = (card: Locator, label: string) => card.locator("label", { hasText: label }).getByText("Auto", { exact: true });

  test("Upload pre-selects the scanned frequency, and saves it with the renewal type chosen", async ({ page }) => {
    const title = `billing-upload-${Date.now()}`;
    await page.route("**/api/import/extract", (route) =>
      route.fulfill({
        json: {
          guessedType: "CONTRACT",
          textUnavailable: false,
          results: {
            CONTRACT: {
              source: "heuristic",
              // The scan's own renewal type is never used.
              fields: { title, provider: "Acme Insurance", cost: "1245.50", billingFrequency: "MONTHLY", renewalType: "AUTO_RENEW" },
            },
          },
        },
      }),
    );
    await page.goto("/import");
    await page.locator('input[type="file"]').first().setInputFiles(pdf(title));
    const frequency = page.getByLabel("Billing frequency");
    await expect(frequency).toHaveValue("MONTHLY");
    await expect(autoBadge(page.locator("main"), "Billing frequency")).toBeVisible();
    await expect(page.getByText(NOTE)).toHaveCount(0);
    const renewal = page.getByLabel("Renewal type", { exact: true });
    await expect(renewal).toHaveValue("MANUAL_RENEWAL");
    await expect(autoBadge(page.locator("main"), "Renewal type")).toHaveCount(0);

    // Not set is still allowed, with a note; picking one by hand drops Auto.
    await frequency.selectOption("");
    await expect(page.getByText(NOTE)).toBeVisible();
    await frequency.selectOption("ANNUALLY");
    await expect(page.getByText(NOTE)).toHaveCount(0);
    await expect(autoBadge(page.locator("main"), "Billing frequency")).toHaveCount(0);
    await renewal.selectOption("AUTO_RENEW");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => saved(title)).toMatchObject([{ billingFrequency: "ANNUALLY", renewalType: "AUTO_RENEW" }]);

    const [{ id }] = await saved(title);
    await page.goto(`/contracts/${String(id)}`);
    await expect(page.getByRole("link", { name: "Add billing frequency" })).toHaveCount(0);
  });

  test("a scan that reads no usable frequency leaves it Not set, and the saved contract says what is missing", async ({ page }) => {
    const title = `billing-missing-${Date.now()}`;
    await page.route("**/api/import/extract", (route) =>
      route.fulfill({
        json: {
          guessedType: "CONTRACT",
          textUnavailable: false,
          results: { CONTRACT: { source: "byok", fields: { title, provider: "Acme Insurance", cost: "1245.50", billingFrequency: "every month" } } },
        },
      }),
    );
    await page.goto("/import");
    await page.locator('input[type="file"]').first().setInputFiles(pdf(title));
    await expect(page.getByLabel("Billing frequency")).toHaveValue("");
    await expect(page.getByText(NOTE)).toBeVisible();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => saved(title)).toMatchObject([{ billingFrequency: null, renewalType: "MANUAL_RENEWAL" }]);

    const [{ id }] = await saved(title);
    await page.goto(`/contracts/${String(id)}`);
    await expect(page.getByText("There's no billing frequency, so this cost isn't counted in Spending")).toBeVisible();
    await page.getByRole("link", { name: "Add billing frequency" }).click();
    await expect(page).toHaveURL(/\/contracts\/[^/]+\/edit#billingFrequency$/);
    await page.locator("#billingFrequency").selectOption("MONTHLY");
    await page.locator("main button[type=submit]").first().click();
    await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
    await expect(page.getByRole("link", { name: "Add billing frequency" })).toHaveCount(0);
  });

  // Review finding: Automatic renewal reminds before the notice deadline
  // (#806), so the card asks for the notice period instead of an end date.
  test("choosing Automatic renewal asks for a notice period, before and after saving", async ({ page }) => {
    const [bare, full] = [`billing-auto-bare-${Date.now()}`, `billing-auto-full-${Date.now()}`];
    const endNote = page.getByText("Without an end date, Hearth can't remind you.");
    const noticeNote = page.getByText(/This contract renews automatically, so Hearth reminds you before the notice deadline/);
    const noticeDays = async (title: string) => {
      const { rows } = await db.execute({ sql: "SELECT noticePeriodDays, renewalType FROM contracts WHERE title = ?", args: [title] });
      return rows.map((row) => ({ ...row }));
    };
    const upload = async (title: string) => {
      await page.route("**/api/import/extract", (route) =>
        route.fulfill({
          json: { guessedType: "CONTRACT", textUnavailable: false, results: { CONTRACT: { source: "heuristic", fields: { title, provider: "Acme" } } } },
        }),
      );
      await page.goto("/import");
      await page.locator('input[type="file"]').first().setInputFiles(pdf(title));
      await expect(page.getByLabel("Renewal type", { exact: true })).toHaveValue("MANUAL_RENEWAL");
    };

    await upload(bare);
    await expect(endNote).toBeVisible();
    await expect(page.getByLabel("Notice period (days)")).toHaveCount(0);
    await page.getByLabel("Renewal type", { exact: true }).selectOption("AUTO_RENEW");
    await expect(endNote).toHaveCount(0);
    await expect(noticeNote).toContainText("Add an end date and a notice period to get reminders.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => noticeDays(bare)).toEqual([{ noticePeriodDays: null, renewalType: "AUTO_RENEW" }]);
    await expect(page.getByRole("link", { name: "Add end date" })).toHaveCount(0);
    await page.getByRole("link", { name: "Add notice period" }).click();
    await expect(page).toHaveURL(/\/contracts\/[^/]+\/edit#noticePeriodDays$/);

    await upload(full);
    await page.getByLabel("Renewal type", { exact: true }).selectOption("AUTO_RENEW");
    await page.getByLabel("Notice period (days)").fill("30");
    await expect(noticeNote).toHaveCount(0);
    // With the notice period in, only the end date is still missing.
    await expect(endNote).toBeVisible();
    await page.locator('input[id$="-endDate"]').fill("2027-03-01");
    await expect(endNote).toHaveCount(0);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => noticeDays(full)).toEqual([{ noticePeriodDays: 30, renewalType: "AUTO_RENEW" }]);
    await expect(page.getByRole("link", { name: "View →" })).toBeVisible();
    await expect(page.getByRole("link", { name: /Add (notice period|end date)/ })).toHaveCount(0);
  });

  test("the Inbox review has both fields too", async ({ page }) => {
    const title = `billing-inbox-${Date.now()}`;
    await page.route("**/api/documents/inbox/*/extract", (route) =>
      route.fulfill({
        json: { fields: { title, provider: "Acme Insurance", cost: "14946", billingFrequency: "ANNUALLY" }, source: "heuristic" },
      }),
    );
    await page.goto("/dashboard");
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles(pdf(title));
    await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();
    await page.goto("/documents/inbox");
    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: `${title}.pdf` });
    await row.getByLabel(/File .* as/).selectOption("CONTRACT");
    await expect(row.getByLabel("Billing frequency")).toHaveValue("ANNUALLY");
    await expect(autoBadge(row, "Billing frequency")).toBeVisible();
    await expect(row.getByLabel("Renewal type", { exact: true })).toHaveValue("MANUAL_RENEWAL");
    // Automatic renewal asks for its notice period here too.
    await expect(row.getByLabel("Notice period (days)")).toHaveCount(0);
    await row.getByLabel("Renewal type", { exact: true }).selectOption("AUTO_RENEW");
    await expect(row.getByText(/Add an end date and a notice period to get reminders\./)).toBeVisible();
    await row.getByLabel("Notice period (days)").fill("45");
    await expect(row.getByText("Without an end date, Hearth can't remind you.")).toBeVisible();
    await row.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => saved(title)).toMatchObject([{ billingFrequency: "ANNUALLY", renewalType: "AUTO_RENEW", noticePeriodDays: 45 }]);
  });
});
