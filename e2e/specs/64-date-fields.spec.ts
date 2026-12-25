import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

// #795 — date fields: a hint while empty on touch screens (iOS and Android
// draw an empty date field blank), and the date in words underneath only when
// the browser writes dates in another order than the household does.
test.use({ storageState: ADMIN_AUTH_FILE });

const endDate = (page: Page) => page.locator("#warrantyEndDate");
const field = (page: Page) => page.locator("div", { has: endDate(page) }).last();
const HINT = "Choose a date";

test.describe("on a touch screen", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test("an empty date field says what to do, and stops once it has a date", async ({ page }) => {
    await page.goto("/products/new");
    await expect(field(page).getByText(HINT)).toBeVisible();
    await endDate(page).fill("2027-07-29");
    await expect(field(page).getByText(HINT)).toHaveCount(0);
    await endDate(page).fill("");
    await expect(field(page).getByText(HINT)).toBeVisible();
  });

  test("a date the app fills in never sits under the hint", async ({ page }) => {
    const purchased = page.locator("#purchaseDate");
    const hint = page.locator("div", { has: purchased }).last().getByText(HINT);
    await page.route("**/api/products/extract", (route) =>
      route.fulfill({ json: { fields: { purchaseDate: "2026-07-29" }, source: "heuristic" } }),
    );
    await page.goto("/products/new");
    await expect(hint).toBeVisible();
    // The scan needs the page's scripts, and the hint shows before them.
    // The submit button is disabled until the page is ready (#609).
    await expect(page.locator('main button[type="submit"]').last()).toBeEnabled();
    await page.locator('input[type="file"]').first().setInputFiles({
      name: "receipt.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4"),
    });
    await expect(purchased).toHaveValue("2026-07-29");
    await expect(hint).toHaveCount(0);

    // It still says it was filled in, to the eye and to a screen reader,
    // until the person changes it.
    await expect(purchased).toHaveClass(/ring-accent\/50/);
    await expect(purchased).toHaveAccessibleDescription(/Auto-filled from the document/);
    await purchased.fill("2026-07-30");
    await expect(purchased).not.toHaveClass(/ring-accent\/50/);
    await expect(purchased).not.toHaveAccessibleDescription(/Auto-filled/);
  });
});

test("the hint is not shown with a mouse, where the browser draws its own", async ({ page }) => {
  await page.goto("/products/new");
  await expect(endDate(page)).toBeVisible();
  await expect(page.getByText(HINT).filter({ visible: true })).toHaveCount(0);
});

// The seeded household uses DD/MM/YYYY.
test.describe("in a browser that writes the month first", () => {
  test.use({ locale: "en-US" });
  test("the date is repeated in the household's order", async ({ page }) => {
    await page.goto("/products/new");
    await endDate(page).fill("2027-07-29");
    await expect(page.getByText("29 Jul 2027")).toBeVisible();
  });
});

test.describe("in a browser that writes the day first", () => {
  test.use({ locale: "en-GB" });
  test("the date is not repeated", async ({ page }) => {
    await page.goto("/products/new");
    await endDate(page).fill("2027-07-29");
    await expect(endDate(page)).toHaveValue("2027-07-29");
    await expect(page.getByText("29 Jul 2027")).toHaveCount(0);
  });
});

test("a date entered before the page has finished loading is kept", async ({ page }) => {
  // The Trade form controls its date field; the others don't.
  await page.goto("/wealth/portfolios/new");
  await page.locator("#name").fill(`Early date ${Date.now()}`);
  await page.getByRole("button", { name: "Add portfolio" }).click();
  await page.waitForURL(/\/wealth\/portfolios\/(?!new$)[^/]+$/);
  await page.goto(`${page.url()}/holdings/new`);
  await page.locator("#ticker").fill("EARLY");
  await page.getByRole("button", { name: "Add holding" }).click();
  await page.waitForURL(/\/holdings\/(?!new$)[^/]+$/);

  // Scripts wait until the date is in, so the page can't be ready before it.
  let release = () => {};
  const entered = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await entered;
    await route.continue();
  });
  await page.goto(`${page.url()}/trades/new`, { waitUntil: "commit" });
  await page.locator("#date").fill("2026-01-01");
  release();
  // Add trade is disabled until the page is ready (#609).
  await expect(page.getByRole("button", { name: "Add trade" })).toBeEnabled();
  await expect(page.locator("#date")).toHaveValue("2026-01-01");
});
