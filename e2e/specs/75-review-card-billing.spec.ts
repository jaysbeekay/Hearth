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
      sql: "SELECT id, billingFrequency, renewalType FROM contracts WHERE title = ?",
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
    await row.getByLabel("Renewal type", { exact: true }).selectOption("FIXED_TERM");
    await row.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => saved(title)).toMatchObject([{ billingFrequency: "ANNUALLY", renewalType: "FIXED_TERM" }]);
  });
});
