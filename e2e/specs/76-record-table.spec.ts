import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";
import { openFormSections } from "../formSections";

// #952 — at desktop widths (lg and up) Contracts and Warranties show as
// table rows whose columns sort from the keyboard, with aria-sort and a
// spoken summary; below lg the lists keep their cards and the table is hidden.

test.use({ storageState: ADMIN_AUTH_FILE });

const PREFIX = `Rowtable ${Date.now()}`;
const LONG_WARRANTY = `${PREFIX} Kettle with a description long enough to run past any column width on the page`;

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
    // Ended long ago: its badge counts days ("Expired … days ago"), so the
    // row must still show the date itself.
    await createContract(page, `${PREFIX} Expired`, "Past Provider", "2020-03-15", "50");
    await page.goto("/products/new");
    await page.locator("#description").fill(LONG_WARRANTY);
    await openFormSections(page);
    await page.locator("#price").fill("80");
    await page.locator("main button[type=submit]").click();
    await page.waitForURL(/\/products\/(?!new$)[^/]+$/);
    await page.close();
  });

  test("desktop shows sortable rows, keyboard reachable and announced", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/contracts?q=${encodeURIComponent(PREFIX)}`);

    const table = page.getByRole("table", { name: "Contracts" });
    await expect(table).toBeVisible();
    const titles = table.locator("tbody tr td:first-child a").filter({ hasNotText: "Expired" });
    await expect(titles).toHaveCount(2);
    // Server order: soonest end date first.
    await expect(titles).toHaveText([`${PREFIX} Bravo`, `${PREFIX} Alpha`]);
    // The cards are rendered but not shown alongside the rows.
    const card = page.locator(`a.block[href^="/contracts/"]`).filter({ hasText: "Zulu Insurance" });
    await expect(card).toHaveCount(1);
    await expect(card).toBeHidden();
    // An expired contract's row says the date as well as how long ago.
    const expiredRow = page.getByRole("row", { name: new RegExp(`${PREFIX} Expired`) });
    await expect(expiredRow.getByText(/^Expired \d+ days ago$/)).toBeVisible();
    await expect(expiredRow.getByText(/15 Mar 2020|Mar 15, 2020|2020-03-15/)).toBeVisible();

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

    // A modified click, or one that ends a text selection, stays on the list.
    const providerCell = table.locator("tbody tr").filter({ hasText: "Zulu Insurance" }).getByText("Zulu Insurance");
    await providerCell.click({ modifiers: ["Shift"] });
    await expect(page).toHaveURL(/\/contracts\?q=/);
    const box = (await providerCell.boundingBox())!;
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    expect(await page.evaluate(() => window.getSelection()?.toString())).toContain("Zulu");
    await expect(page).toHaveURL(/\/contracts\?q=/);

    // A plain click on the row outside its title opens the record.
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await providerCell.click();
    await page.waitForURL(/\/contracts\/(?!new$)[^/?]+$/);
    await expect(page.getByRole("heading", { level: 1, name: `${PREFIX} Alpha` })).toBeVisible();
  });

  test("Warranties show as rows too, and a long title doesn't widen the table", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`/products?q=${encodeURIComponent(PREFIX)}`);
    const table = page.getByRole("table", { name: "Warranties" });
    await expect(table).toBeVisible();
    await expect(table.getByRole("link", { name: LONG_WARRANTY, exact: true })).toBeVisible();
    // No maker: the cell says so rather than being silent.
    const kettleRow = table.getByRole("row", { name: new RegExp(LONG_WARRANTY) });
    await expect(kettleRow.getByRole("cell").nth(1)).toHaveText("—None");
    const priceHeader = table.getByRole("columnheader", { name: /Price/ });
    await priceHeader.getByRole("button").click();
    await expect(priceHeader).toHaveAttribute("aria-sort", "ascending");
    // No sideways scroll: the table fits its card.
    const fits = await table.evaluate((el) => el.scrollWidth <= el.parentElement!.clientWidth);
    expect(fits).toBe(true);
  });

  test("tablet width (below lg) keeps the cards and hides the table", async ({ page }) => {
    await page.setViewportSize({ width: 1023, height: 900 });
    await page.goto(`/contracts?q=${encodeURIComponent(PREFIX)}`);
    await expect(page.getByRole("table", { name: "Contracts" })).toBeHidden();
    await expect(page.getByRole("link", { name: new RegExp(`${PREFIX} Alpha`) })).toBeVisible();
  });

  test("phone width keeps the cards and hides the table", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/contracts?q=${encodeURIComponent(PREFIX)}`);
    await expect(page.getByRole("table", { name: "Contracts" })).toBeHidden();
    await expect(page.getByRole("link", { name: new RegExp(`${PREFIX} Alpha`) })).toBeVisible();
  });
});
