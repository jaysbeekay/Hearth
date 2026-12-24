import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@libsql/client";
import { ADMIN_AUTH_FILE, ADMIN_EMAIL, DATABASE_URL } from "../env";
import { openFormSections } from "../formSections";
import { textPdfBytes } from "../textPdf";

test.use({ storageState: ADMIN_AUTH_FILE });

// #920 — "Total EUR 45.00" filled in 45.00 and left Currency on the member's
// own, so it was saved as 45.00 AUD.
test.describe.serial("a scanned amount's currency", () => {
  const db = createClient({ url: DATABASE_URL });
  let before: string;

  test.beforeAll(async () => {
    const { rows } = await db.execute({ sql: "SELECT preferredCurrency FROM users WHERE email = ?", args: [ADMIN_EMAIL] });
    before = String(rows[0].preferredCurrency);
    await db.execute({ sql: "UPDATE users SET preferredCurrency = 'AUD' WHERE email = ?", args: [ADMIN_EMAIL] });
  });
  test.afterAll(async () => {
    await db.execute({ sql: "UPDATE users SET preferredCurrency = ? WHERE email = ?", args: [before, ADMIN_EMAIL] });
    db.close();
  });

  const pdf = (...lines: string[]) => ({ name: "invoice.pdf", mimeType: "application/pdf", buffer: textPdfBytes(lines) });

  async function saved(title: string) {
    const { rows } = await db.execute({ sql: "SELECT cost, currency FROM contracts WHERE title = ?", args: [title] });
    return rows.map((row) => [row.cost, row.currency]);
  }

  async function scanContract(page: Page, title: string, total: string) {
    await page.locator("#title").fill(title);
    await page.locator('input[type="file"]').first().setInputFiles(pdf("Harbour Energy Pty Ltd", `Total ${total}`));
    await expect(page.locator("#cost")).toHaveValue("45.00");
  }

  test("fills Currency, survives a failed save, and shows on both review screens", async ({ page }) => {
    test.setTimeout(120_000);
    const title = `Scanned euros ${Date.now()}`;
    await page.goto("/contracts/new");
    await scanContract(page, title, "EUR 45.00");
    await expect(page.locator("#currency")).toHaveValue("EUR");
    await expect(page.getByRole("list", { name: "Auto-filled fields" })).toContainText("Currency");

    await page.locator("#category").selectOption("OTHER");
    await openFormSections(page);
    await page.locator("#startDate").fill("2099-06-01");
    await page.locator("#endDate").fill("2099-01-01");
    await page.getByRole("button", { name: "Save for later review" }).click();
    await expect(page.getByText("End date can't be before the start date.").first()).toBeVisible();
    await expect(page.locator("#currency")).toHaveValue("EUR");

    await page.locator("#endDate").fill("2099-12-01");
    await page.getByRole("button", { name: "Save for later review" }).click();
    await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
    expect(await saved(title)).toEqual([[45, "EUR"]]);
    await expect(page.getByLabel("Cost (EUR)")).toHaveValue("45.00");
    await page.goto("/review");
    await expect(page.getByRole("region", { name: title }).getByLabel("Cost (EUR)")).toHaveValue("45.00");
    await page.getByRole("button", { name: /^Confirm all/ }).click();
    // Only this record: others that can't be confirmed may stay on the page.
    await expect(page.getByRole("region", { name: title })).toHaveCount(0);
  });

  test("leaves Currency alone for an ambiguous sign", async ({ page }) => {
    await page.goto("/contracts/new");
    await scanContract(page, "Dollars", "$45.00");
    await expect(page.locator("#currency")).toHaveValue("AUD");
    await expect(page.getByRole("list", { name: "Auto-filled fields" })).not.toContainText("Currency");
  });

  test("never replaces one the person picked, or goes with an amount they typed", async ({ page }) => {
    await page.goto("/contracts/new");
    await page.locator("#currency").selectOption("NZD");
    await scanContract(page, "Picked", "EUR 45.00");
    await expect(page.locator("#currency")).toHaveValue("NZD");

    await page.goto("/contracts/new");
    await page.locator("#currency").selectOption("NZD");
    await page.locator("#currency").selectOption("AUD");
    await scanContract(page, "Picked their own again", "EUR 45.00");
    await expect(page.locator("#currency")).toHaveValue("AUD");

    await page.goto("/contracts/new");
    await page.locator("#cost").fill("45.00");
    await scanContract(page, "Typed", "EUR 60.00");
    await expect(page.locator("#provider")).toHaveValue("Harbour Energy Pty Ltd");
    await expect(page.locator("#currency")).toHaveValue("AUD");
  });

  test("a renewal, which keeps its currency, says the document's is different", async ({ page }) => {
    const title = `Renewed ${Date.now()}`;
    await page.goto("/contracts/new");
    await page.locator("#title").fill(title);
    await page.locator("#provider").fill("Harbour");
    await page.locator("#endDate").fill("2099-12-01");
    await page.locator("#category").selectOption("OTHER");
    await page.locator("main button[type=submit]").first().click();
    await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
    await page.goto(`${page.url()}/renew`);
    await page.locator('input[type="file"]').setInputFiles(pdf("Harbour", "Total EUR 45.00"));
    await expect(page.getByText("The document's cost is in EUR, but this contract is in AUD.")).toBeVisible();
    await expect(page.locator("#cost")).toHaveValue("45.00");
  });

  test("fills Upload's Currency, and a picked one stays", async ({ page }) => {
    const title = `Uploaded ${Date.now()}`;
    await page.goto("/import");
    await page.locator('input[type="file"]').first().setInputFiles(pdf("Harbour Energy Pty Ltd", "Policy number: POL-12345", "Total EUR 45.00"));
    const currency = page.getByLabel(/^Currency/);
    await expect(currency).toHaveValue("EUR");
    await page.getByLabel(/^File as/).selectOption("PRODUCT");
    await expect(currency).toHaveValue("EUR");
    await currency.selectOption("NZD");
    await page.getByLabel(/^File as/).selectOption("CONTRACT");
    await expect(currency).toHaveValue("NZD");
    await page.locator('input[id$="-title"]').fill(title);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => saved(title)).toEqual([[45, "NZD"]]);
  });

  test("fills the Inbox's Currency", async ({ page }) => {
    const title = `Inboxed ${Date.now()}`;
    await page.route("**/api/documents/inbox/*/extract", (route) =>
      route.fulfill({ json: { fields: { title, provider: "Acme", cost: "45", currency: "EUR" }, source: "heuristic" } }),
    );
    await page.goto("/dashboard");
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles({ ...pdf(title), name: `${title}.pdf` });
    await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();
    await page.goto("/documents/inbox");
    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: `${title}.pdf` });
    await expect(row.getByLabel(/^Currency/)).toHaveValue("EUR");
    await row.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => saved(title)).toEqual([[45, "EUR"]]);
  });

  // #798 — "Repeat scan" keeps what the person did to the row.
  test("a repeat scan in the Inbox keeps the currency with its amount, and one that was picked", async ({ page }) => {
    const title = `Repeated ${Date.now()}`;
    let answer: object = { title, provider: "Acme", cost: "45", currency: "EUR" };
    await page.route("**/api/documents/inbox/*/extract", (route) => route.fulfill({ json: { fields: answer, source: "heuristic" } }));
    await page.goto("/dashboard");
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles({ ...pdf(title), name: `${title}.pdf` });
    await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();
    await page.goto("/documents/inbox");
    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: `${title}.pdf` });
    const currency = row.getByLabel(/^Currency/);
    const cost = row.getByLabel(/^Cost/);
    const provider = row.getByLabel(/^Provider/);
    const repeatScan = async (fields: { provider: string; cost?: string; currency?: string }) => {
      answer = fields;
      await row.getByRole("button", { name: "Repeat scan" }).click();
      await expect(provider).toHaveValue(fields.provider);
    };
    await expect(currency).toHaveValue("EUR");

    await repeatScan({ provider: "Second", cost: "50", currency: "USD" });
    await expect(cost).toHaveValue("50");
    await expect(currency).toHaveValue("USD");

    await cost.fill("51");
    await repeatScan({ provider: "Third", cost: "60", currency: "GBP" });
    await expect(cost).toHaveValue("51");
    await expect(currency).toHaveValue("USD");

    await currency.selectOption("NZD");
    await repeatScan({ provider: "Fourth", cost: "60", currency: "GBP" });
    await expect(currency).toHaveValue("NZD");
  });
});
