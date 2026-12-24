import { test, expect } from "@playwright/test";
import { openTestDb } from "../db";
import { ADMIN_AUTH_FILE } from "../env";
import { textPdfBytes } from "../textPdf";

test.use({ storageState: ADMIN_AUTH_FILE });

// #937 — a Contract saved from Upload or the Inbox had no billing frequency
// and was always Manual renewal, so its cost was left out of Spending.
test.describe.serial("an uploaded contract keeps its billing frequency and renewal type", () => {
  const db = openTestDb();
  test.afterAll(() => db.close());

  const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: textPdfBytes([name]) });

  async function saved(title: string) {
    const { rows } = await db.execute({
      sql: "SELECT billingFrequency, renewalType FROM contracts WHERE title = ?",
      args: [title],
    });
    return rows.map((row) => [row.billingFrequency, row.renewalType]);
  }

  test("Upload pre-selects the scanned frequency and saves the chosen renewal type", async ({ page }) => {
    const title = `Car insurance ${Date.now()}`;
    await page.route("**/api/import/extract", (route) =>
      route.fulfill({
        json: {
          guessedType: "CONTRACT",
          textUnavailable: false,
          results: {
            CONTRACT: {
              fields: { title, provider: "Acme Insure", cost: "1245.50", billingFrequency: "MONTHLY" },
              source: "heuristic",
            },
          },
        },
      }),
    );
    await page.goto("/import");
    await page.locator('input[type="file"]').first().setInputFiles(pdf(`${title}.pdf`));
    // Marked Auto, like the other scanned fields.
    const frequency = page.getByLabel(/^Billing frequency.*auto-filled/);
    await expect(frequency).toHaveValue("MONTHLY");
    await page.getByLabel("Renewal type", { exact: true }).selectOption("AUTO_RENEW");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => saved(title)).toEqual([["MONTHLY", "AUTO_RENEW"]]);
  });

  test("the Inbox shows both and saves the ones chosen", async ({ page }) => {
    const title = `inbox-billing-${Date.now()}`;
    await page.route("**/api/documents/inbox/*/extract", (route) =>
      route.fulfill({
        json: { fields: { title, provider: "Acme", cost: "45", billingFrequency: "MONTHLY" }, source: "heuristic" },
      }),
    );
    await page.goto("/dashboard");
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles(pdf(`${title}.pdf`));
    await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();
    await page.goto("/documents/inbox");
    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: `${title}.pdf` });
    await row.getByLabel(/File .* as/).selectOption("CONTRACT");
    await expect(row.getByLabel(/^Billing frequency.*auto-filled/)).toHaveValue("MONTHLY");
    const frequency = row.getByLabel(/^Billing frequency/);
    await frequency.selectOption("ANNUALLY");
    await row.getByLabel("Renewal type", { exact: true }).selectOption("FIXED_TERM");
    await row.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => saved(title)).toEqual([["ANNUALLY", "FIXED_TERM"]]);
  });

  test("a contract with a cost and no frequency says so, with a link to add it", async ({ page }) => {
    const title = `no-frequency-${Date.now()}`;
    await page.route("**/api/import/extract", (route) =>
      route.fulfill({
        json: {
          guessedType: "CONTRACT",
          textUnavailable: false,
          results: { CONTRACT: { fields: { title, provider: "Acme", cost: "99" }, source: "heuristic" } },
        },
      }),
    );
    await page.goto("/import");
    await page.locator('input[type="file"]').first().setInputFiles(pdf(`${title}.pdf`));
    // Saving stays allowed, with a note that the cost won't be counted.
    await expect(page.getByLabel(/^Billing frequency/)).toHaveAccessibleDescription(/won't count toward/);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => saved(title)).toEqual([[null, "MANUAL_RENEWAL"]]);
    const { rows } = await db.execute({ sql: "SELECT id FROM contracts WHERE title = ?", args: [title] });
    const id = String(rows[0].id);

    await page.goto(`/contracts/${id}`);
    await expect(page.getByText(/no billing frequency, so this cost isn.t counted/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Add billing frequency" })).toHaveAttribute(
      "href",
      `/contracts/${id}/edit#billingFrequency`,
    );
  });
});
