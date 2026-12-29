import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";
import { axeViolations } from "../axe";
import { seedEveryPage } from "../everyPage";

// #837: every control has a name a screen reader can say, and every page its
// landmarks. axe runs over every page at phone and desktop width.

const PHONE = { width: 390, height: 844 };

test.describe("signed in", () => {
  test.use({ storageState: ADMIN_AUTH_FILE, viewport: PHONE });

  test("axe finds nothing on any page", async ({ page }) => {
    test.setTimeout(900_000);
    for (const path of await seedEveryPage()) {
      await page.goto(path);
      await expect(page.locator("main h1").first(), path).not.toHaveText("Something went wrong");
      expect(new URL(page.url()).pathname, `${path} redirected`).toBe(path);
      expect.soft(await axeViolations(page), `${path} on a phone`).toEqual([]);
      await page.setViewportSize({ width: 1280, height: 900 });
      expect.soft(await axeViolations(page), `${path} on a desktop`).toEqual([]);
      await page.setViewportSize(PHONE);
    }

    // The Not found page has no app layout around it.
    for (const path of ["/no-such-page", "/contracts/unknown"]) {
      await page.goto(path);
      expect.soft(await axeViolations(page), path).toEqual([]);
      await expect.soft(page.locator("main"), path).toHaveCount(1);
    }
  });

  test("axe finds nothing on the More and Filters sheets", async ({ page }) => {
    await page.goto("/contracts");
    const more = page.getByRole("button", { name: "More navigation options" });
    // The space is in the text itself, not only in how a browser lays it out.
    await expect(more).toHaveText(/More navigation options/);
    await more.click();
    await expect(page.getByRole("dialog", { name: "More navigation options" })).toBeVisible();
    expect.soft(await axeViolations(page), "More").toEqual([]);
    await page.keyboard.press("Escape");
    await page.locator("main").getByRole("button", { name: "Filters", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Filters" })).toBeVisible();
    expect.soft(await axeViolations(page), "Filters").toEqual([]);
  });
});

test("axe finds nothing on the signed-out pages", async ({ page }) => {
  await page.setViewportSize(PHONE);
  for (const path of ["/login", "/forgot-password", "/reset-password/unknown", "/accept-invitation/unknown"]) {
    await page.goto(path);
    await page.locator("h1").first().waitFor();
    expect.soft(await axeViolations(page), path).toEqual([]);
    await expect.soft(page.locator("main"), path).toHaveCount(1);
  }
});
