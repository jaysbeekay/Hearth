import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

// #790 — iOS zooms the page when a focused field's text is under 16px, and
// leaves it zoomed. Fields are 16px on touch screens and stay 14px elsewhere.
test.use({ storageState: ADMIN_AUTH_FILE });

const PAGES = ["/contracts/new", "/products/new", "/vehicles/new", "/home/new", "/travel/new", "/contracts", "/settings"];

/** The text size of every field someone can type in or pick from. */
function fieldSizes(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("input, select, textarea")]
      .filter((el) => !["hidden", "checkbox", "radio", "file"].includes(el.getAttribute("type") ?? ""))
      .map((el) => ({ field: el.id || el.getAttribute("name") || el.outerHTML.slice(0, 80), size: parseFloat(getComputedStyle(el).fontSize) })),
  );
}

test.describe("on a touch screen", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test("no field is small enough for iOS to zoom, and forms still fit", async ({ page }) => {
    for (const path of PAGES) {
      await page.goto(path);
      const fields = await fieldSizes(page);
      expect(fields.length, path).toBeGreaterThan(0);
      expect(fields.filter((f) => f.size < 16), path).toEqual([]);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, path).toBeLessThanOrEqual(1);
    }
    // Zooming by hand still works.
    await expect(page.locator('meta[name="viewport"]')).not.toHaveAttribute("content", /maximum-scale|user-scalable/);
  });
});

test("fields keep their 14px text with a mouse", async ({ page }) => {
  await page.goto("/contracts/new");
  await expect(page.locator("#title")).toHaveCSS("font-size", "14px");
});
