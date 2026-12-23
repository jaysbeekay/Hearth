import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@libsql/client";
import { ADMIN_AUTH_FILE, ADMIN_EMAIL, DATABASE_URL } from "../env";
import { textPdfBytes } from "../textPdf";

test.use({ storageState: ADMIN_AUTH_FILE });

// #817 — Upload and the Inbox saved everything in AUD, and editing an Item
// put it back to AUD.
test.describe.serial("a record keeps the member's currency", () => {
  const db = createClient({ url: DATABASE_URL });
  let before: string;

  const setCurrency = (code: string) =>
    db.execute({ sql: "UPDATE users SET preferredCurrency = ? WHERE email = ?", args: [code, ADMIN_EMAIL] });

  test.beforeAll(async () => {
    const { rows } = await db.execute({ sql: "SELECT preferredCurrency FROM users WHERE email = ?", args: [ADMIN_EMAIL] });
    before = String(rows[0].preferredCurrency);
    await setCurrency("ZAR");
  });
  test.afterAll(async () => {
    await setCurrency(before);
    db.close();
  });

  const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: textPdfBytes([name]) });

  async function savedCurrency(table: "contracts" | "products", column: string, value: string) {
    const { rows } = await db.execute({ sql: `SELECT currency FROM ${table} WHERE ${column} = ?`, args: [value] });
    return rows.map((row) => row.currency);
  }

  async function uploadOne(page: Page, name: string) {
    await page.route("**/api/import/extract", (route) =>
      route.fulfill({ json: { guessedType: "PRODUCT", textUnavailable: false, results: {} } }),
    );
    await page.goto("/import");
    await page.locator('input[type="file"]').first().setInputFiles(pdf(name));
    await expect(page.locator('input[id$="-description"]')).toBeVisible();
  }

  test("Upload starts on it, and saves the one chosen", async ({ page }) => {
    const [own, chosen] = [`own-${Date.now()}`, `chosen-${Date.now()}`];
    await uploadOne(page, `${own}.pdf`);
    await expect(page.getByLabel("Currency", { exact: true })).toHaveValue("ZAR");
    await page.locator('input[id$="-price"]').fill("6499");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => savedCurrency("products", "description", own)).toEqual(["ZAR"]);

    await uploadOne(page, `${chosen}.pdf`);
    await page.getByLabel("Currency", { exact: true }).selectOption("EUR");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => savedCurrency("products", "description", chosen)).toEqual(["EUR"]);
  });

  test("the Inbox starts on it", async ({ page }) => {
    const name = `inbox-currency-${Date.now()}`;
    await page.route("**/api/documents/inbox/*/extract", (route) =>
      route.fulfill({ json: { fields: { title: name, provider: "Acme", cost: "45" }, source: "heuristic" } }),
    );
    await page.goto("/dashboard");
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles(pdf(`${name}.pdf`));
    await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();
    await page.goto("/documents/inbox");
    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: `${name}.pdf` });
    await row.getByLabel(/File .* as/).selectOption("CONTRACT");
    await expect(row.getByLabel("Currency", { exact: true })).toHaveValue("ZAR");
    await row.getByRole("button", { name: "Save", exact: true }).click();
    await expect.poll(() => savedCurrency("contracts", "title", name)).toEqual(["ZAR"]);
  });

  test("an Item starts on it, and editing the Item leaves it alone", async ({ page }) => {
    const label = `Currency item ${Date.now()}`;
    await page.goto("/settings/modules");
    const enable = page.locator("li", { hasText: "Inventory" }).getByRole("button", { name: "Enable" });
    if (await enable.count()) {
      await enable.click();
      await expect(page.locator("body")).toContainText("Module enabled.");
    }
    await page.goto("/inventory/new");
    await expect(page.locator("#currency")).toHaveValue("ZAR");
    await page.locator("#label").fill(label);
    await page.locator("#purchasePrice").fill("900");
    await page.getByRole("button", { name: "Add item" }).click();
    await page.waitForURL(/\/inventory\/(?!new$)[^/]+$/);

    await setCurrency("USD");
    await page.goto(`${page.url()}/edit`);
    await expect(page.locator("#currency")).toHaveValue("ZAR");
    await page.locator("#location").fill("Garage");
    await page.locator("main button[type=submit]").first().click();
    await page.waitForURL(/\/inventory\/(?!new$)[^/]+$/);
    const { rows } = await db.execute({ sql: "SELECT currency, location FROM inventory_items WHERE label = ?", args: [label] });
    expect(rows.map((r) => [r.currency, r.location])).toEqual([["ZAR", "Garage"]]);
  });
});
