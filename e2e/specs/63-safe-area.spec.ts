import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

// #783: the iOS app draws the page under the status bar and home indicator, so
// the page has to keep its own controls clear of them.
const PHONE = { width: 390, height: 844 };
const TABLET = { width: 820, height: 1180 };
const LANDSCAPE = { width: 740, height: 390 };

async function openWithInsets(
  page: Page,
  path: string,
  viewport: { width: number; height: number },
  insets: { top?: number; bottom?: number; left?: number; right?: number },
) {
  await page.setViewportSize(viewport);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets });
  await page.goto(path);
  // Without viewport-fit=cover iOS reports every inset as 0.
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content", /viewport-fit=cover/);
}

async function boxOf(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`${selector} isn't visible`);
  return box;
}

test.describe("signed in", () => {
  test.use({ storageState: ADMIN_AUTH_FILE });

  test("phone header and bottom bar clear the status bar and home indicator", async ({ page }) => {
    await openWithInsets(page, "/dashboard", PHONE, { top: 59, bottom: 34 });

    const search = page.locator("header").getByRole("button", { name: "Search" });
    expect((await search.boundingBox())!.y).toBeGreaterThanOrEqual(59);
    // The button opens the dialog through a client-only event, so allow for hydration.
    await expect(async () => {
      await search.click();
      await expect(page.getByRole("dialog")).toBeVisible({ timeout: 1000 });
    }).toPass();

    const link = await boxOf(page, 'nav a[href="/contracts"]:visible');
    expect(link.y + link.height).toBeLessThanOrEqual(PHONE.height - 34);
  });

  test("tablet sidebar and page heading clear the status bar", async ({ page }) => {
    await openWithInsets(page, "/dashboard", TABLET, { top: 32, bottom: 20 });
    expect((await boxOf(page, 'aside[aria-label="Sidebar"] span')).y).toBeGreaterThanOrEqual(32);
    expect((await boxOf(page, "main h1")).y).toBeGreaterThanOrEqual(32);
  });

  test("landscape content and bottom bar clear the notch at the sides", async ({ page }) => {
    await openWithInsets(page, "/dashboard", LANDSCAPE, { left: 59, right: 59, bottom: 21 });
    expect((await boxOf(page, "main h1")).x).toBeGreaterThanOrEqual(59);
    expect((await boxOf(page, 'nav a[href="/dashboard"]:visible')).x).toBeGreaterThanOrEqual(59);
  });
});

test("sign-in page clears the status bar when it is taller than the screen", async ({ page }) => {
  await openWithInsets(page, "/login", { width: 390, height: 300 }, { top: 59, bottom: 34 });
  expect((await boxOf(page, "h1")).y).toBeGreaterThanOrEqual(59);
});
