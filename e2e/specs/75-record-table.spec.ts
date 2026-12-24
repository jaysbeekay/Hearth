import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";
import { openFormSections } from "../formSections";

// #952 — at desktop widths Contracts show as table rows whose columns sort
// from the keyboard, with aria-sort and a spoken summary; below md the list
// keeps its cards and the table is hidden.

test.use({ storageState: ADMIN_AUTH_FILE });

const PREFIX = `Rowtable ${Date.now()}`;

async function createContract(page: Page, title: string, provider: string, endDate: string, cost: string) {
  await page.goto("/contracts/new");
  await page.locator("#title").fill(title);
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill(provider);
  await page.locator("#endDate").fill(endDate);
  await page.locator("#cost").fill(cost);
  await page.locator("#billingFrequency").selectOption("MONTHLY");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
}

test.describe.serial("record table", () => {
  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage({ storageState: ADMIN_AUTH_FILE });
    // Far from today and from each other, so no timezone or due window matters.
    await createContract(page, `${PREFIX} Alpha`, "Zulu Insurance", "2031-06-01", "300");
    await createContract(page, `${PREFIX} Bravo`, "Alpha Telecom", "2030-01-15", "100");
    await page.close();
  });

  test("desktop shows sortable rows, keyboard reachable and announced", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/contracts?q=${encodeURIComponent(PREFIX)}`);

    const table = page.getByRole("table", { name: "Contracts" });
    await expect(table).toBeVisible();
    const titles = table.locator("tbody tr td:first-child a");
    await expect(titles).toHaveCount(2);
    // Server order: soonest end date first.
    await expect(titles).toHaveText([`${PREFIX} Bravo`, `${PREFIX} Alpha`]);
    // The cards are not shown alongside the rows.
    await expect(page.locator(`a.block[href^="/contracts/"]`).filter({ hasText: "Zulu Insurance" })).toBeHidden();

    const providerHeader = table.getByRole("columnheader", { name: /Provider/ });
    const providerButton = providerHeader.getByRole("button");
    await providerButton.focus();
    await page.keyboard.press("Enter");
    await expect(providerHeader).toHaveAttribute("aria-sort", "ascending");
    await expect(titles).toHaveText([`${PREFIX} Bravo`, `${PREFIX} Alpha`]);
    await expect(page.getByText("Sorted by Provider, ascending")).toBeAttached();

    await page.keyboard.press("Space");
    await expect(providerHeader).toHaveAttribute("aria-sort", "descending");
    await expect(titles).toHaveText([`${PREFIX} Alpha`, `${PREFIX} Bravo`]);

    const costHeader = table.getByRole("columnheader", { name: /Cost/ });
    await costHeader.getByRole("button").click();
    await expect(costHeader).toHaveAttribute("aria-sort", "ascending");
    await expect(providerHeader).not.toHaveAttribute("aria-sort", /.+/);
    await expect(titles).toHaveText([`${PREFIX} Bravo`, `${PREFIX} Alpha`]);

    // A click on the row outside its title opens the record too.
    await table.locator("tbody tr").filter({ hasText: "Zulu Insurance" }).getByText("Zulu Insurance").click();
    await page.waitForURL(/\/contracts\/(?!new$)[^/?]+$/);
    await expect(page.getByRole("heading", { level: 1, name: `${PREFIX} Alpha` })).toBeVisible();
  });

  test("phone width keeps the cards and hides the table", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/contracts?q=${encodeURIComponent(PREFIX)}`);
    await expect(page.getByRole("table", { name: "Contracts" })).toBeHidden();
    await expect(page.getByRole("link", { name: new RegExp(`${PREFIX} Alpha`) })).toBeVisible();
  });
});
