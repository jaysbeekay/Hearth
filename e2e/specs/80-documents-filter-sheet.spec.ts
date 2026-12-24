import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

test.use({ storageState: ADMIN_AUTH_FILE });

// #944 — on a phone the Documents page's "Belongs to" chips and its two
// selects filled the first screen. They sit behind one Filters button now,
// the sheet the Contracts and Warranties lists use.
test.describe("Documents filters on a phone (#944)", () => {
  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage({ storageState: ADMIN_AUTH_FILE });
    const stamp = Date.now();
    const filename = `filter_sheet_${stamp}.pdf`;
    await page.goto("/contracts/new");
    await page.locator("#title").fill(`Filter Sheet Contract ${stamp}`);
    await page.locator("#category").selectOption("OTHER");
    await page.locator("#provider").fill("Filter Sheet Provider");
    await Promise.all([
      page.waitForURL(/\/contracts\/(?!new$)[^/]+$/),
      page.locator("main button[type=submit]").click(),
    ]);
    await page.locator('input[type="file"]').first().setInputFiles({
      name: filename,
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\nfilter sheet fixture\n"),
    });
    await page.locator('form:has(input[type="file"]) button[type="submit"]').first().click();
    await page.waitForSelector(`text=${filename}`);
    await page.close();
  });

  test("the filters sit in a sheet and the first document is on the first screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/documents");

    const main = page.locator("main");
    const filters = main.getByRole("button", { name: /^Filters/ });
    await expect(filters).toHaveText("Filters");
    await expect(main.getByRole("group", { name: "Belongs to" })).toHaveCount(0);
    await expect(main.getByRole("combobox", { name: "Filter by document type" })).toHaveCount(0);

    // Whichever document is newest: other specs file some dated ahead of this one.
    const first = await main.getByRole("link", { name: /\.(pdf|png|jpe?g)$/i }).first().boundingBox();
    expect(first!.y + first!.height).toBeLessThan(844);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);

    await filters.click();
    const sheet = page.getByRole("dialog", { name: "Filters" });
    await expect(sheet.getByRole("group", { name: "Belongs to" }).getByRole("link", { name: /^All \(\d+\)$/ })).toBeVisible();
    await expect(sheet.getByRole("combobox", { name: "Sort documents" })).toBeVisible();

    await sheet.getByRole("combobox", { name: "Filter by document type" }).selectOption("OTHER");
    await sheet.getByRole("button", { name: "Done" }).click();
    await expect(filters).toHaveText("Filters (1)");

    await filters.click();
    await sheet.getByRole("link", { name: /^Contracts \(\d+\)$/ }).click();
    await page.waitForURL(/type=Contracts/);
    // Choosing a chip leaves the sheet open, and both filters are counted.
    await expect(sheet.getByRole("link", { name: /^Contracts \(\d+\)$/ })).toBeVisible();
    await sheet.getByRole("button", { name: "Done" }).click();
    await expect(filters).toHaveText("Filters (2)");

    // A "Belongs to" with nothing in it keeps the sheet open too: it is the way back.
    await page.goto("/documents?type=NoSuchArea");
    await filters.click();
    await sheet.getByRole("link", { name: /^All \(\d+\)$/ }).click();
    await page.waitForURL(/\/documents$/);
    await expect(sheet).toBeVisible();
  });

  test("on a desktop the chips and selects stay on the page", async ({ page }) => {
    await page.goto("/documents");
    const main = page.locator("main");
    await expect(main.getByRole("group", { name: "Belongs to" })).toBeVisible();
    await expect(main.getByRole("combobox", { name: "Filter by document type" })).toBeVisible();
    await expect(main.getByRole("button", { name: /^Filters/ })).toHaveCount(0);
  });
});
