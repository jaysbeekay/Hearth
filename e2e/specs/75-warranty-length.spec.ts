import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

// #941 — a receipt states a warranty length, not an end date. Beside Warranty
// end date, a "Warranty length (months)" field offers the end date it gives
// from the purchase date, filled only once the person takes it (ADR 0004).
test.use({ storageState: ADMIN_AUTH_FILE });

const length = (page: Page) => page.getByLabel("Warranty length (months)");
const endDate = (page: Page) => page.locator("#warrantyEndDate");
const NEEDS_PURCHASE = "Add a purchase date to work out the end date.";

async function openForm(page: Page) {
  await page.goto("/products/new");
  // The field needs the page's scripts (#609).
  await expect(page.locator('main button[type="submit"]').last()).toBeEnabled();
}

test("a typed length offers the end date, and fills it only when taken", async ({ page }) => {
  await openForm(page);
  await length(page).fill("24");
  await expect(page.getByText(NEEDS_PURCHASE)).toBeVisible();
  await expect(length(page)).toHaveAccessibleDescription(NEEDS_PURCHASE);

  await page.locator("#purchaseDate").fill("2028-02-29");
  const offer = page.getByRole("button", { name: /24 months from purchase/ });
  await expect(offer).toBeVisible();
  await expect(page.getByText(NEEDS_PURCHASE)).toHaveCount(0);
  await expect(endDate(page)).toHaveValue("");

  // Enter in the length doesn't save the form.
  await length(page).press("Enter");
  await expect(page).toHaveURL(/\/products\/new$/);

  // By keyboard: from the length to the offer, and Enter takes it.
  await page.keyboard.press("Tab");
  await expect(offer).toBeFocused();
  await page.keyboard.press("Enter");
  // A leap day two years on lands on the last day of February.
  await expect(endDate(page)).toHaveValue("2030-02-28");
  await expect(length(page)).toHaveCount(0);
  // The offer is gone, so the keyboard carries on from the end date.
  await expect(endDate(page)).toBeFocused();
});

test("a length that isn't a whole number of months offers nothing", async ({ page }) => {
  await openForm(page);
  await page.locator("#purchaseDate").fill("2026-08-31");
  for (const text of ["0", "1.5", "601"]) {
    await length(page).fill(text);
    await expect(page.getByRole("button", { name: /from purchase/ })).toHaveCount(0);
    await expect(length(page)).toHaveAccessibleDescription("Enter a whole number of months, up to 600.");
  }
  await length(page).fill("18");
  await page.getByRole("button", { name: /18 months from purchase/ }).click();
  await expect(endDate(page)).toHaveValue("2028-02-29");
});

test("the length is a calculator only: it never blocks or joins a save", async ({ page }) => {
  await openForm(page);
  const name = `Length calculator ${Date.now()}`;
  await page.locator("#description").fill(name);
  // A length it can't use is never checked by the browser: the save goes ahead.
  await length(page).fill("1e");
  await page.locator('main button[type="submit"]').last().click();
  await expect(page).not.toHaveURL(/\/products\/new$/);
  await expect(page.getByText(name).first()).toBeVisible();
});

test("a later scan never replaces a length the person typed", async ({ page }) => {
  // The second scan matches the typed length, which mustn't make it look
  // like a scan's own from then on.
  const scans = [
    { warrantyMonths: "12" },
    { warrantyMonths: "24", vendor: "SECOND-SCAN" },
    { warrantyMonths: "36", model: "THIRD-SCAN" },
  ];
  await page.route("**/api/products/extract", (route) =>
    route.fulfill({ json: { fields: scans.shift(), source: "heuristic" } }),
  );
  await openForm(page);
  const file = page.locator('input[type="file"]').first();
  const scan = (name: string) => file.setInputFiles({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await scan("first.pdf");
  await expect(length(page)).toHaveValue("12");
  await length(page).fill("24");
  await scan("second.pdf");
  // Each scan has landed once its own field is in.
  await expect(page.locator("#vendor")).toHaveValue("SECOND-SCAN");
  await expect(length(page)).toHaveValue("24");
  await scan("third.pdf");
  await expect(page.locator("#model")).toHaveValue("THIRD-SCAN");
  await expect(length(page)).toHaveValue("24");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test("the length and its offer fit the screen and can be tapped", async ({ page }) => {
    await openForm(page);
    await page.locator("#purchaseDate").fill("2026-11-14");
    await length(page).fill("12");
    const offer = page.getByRole("button", { name: /12 months from purchase/ });
    const box = await offer.boundingBox();
    expect(box).not.toBeNull();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(375);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await offer.tap();
    await expect(endDate(page)).toHaveValue("2027-11-14");
  });
});
