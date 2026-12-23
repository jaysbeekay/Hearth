import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE, FIXTURES_FILE, type Fixtures } from "../env";
import { readFileSync } from "node:fs";

// #816: on a phone, Back sits in the top bar in place of the logo.
test.use({ storageState: ADMIN_AUTH_FILE });

const STATUS_BAR = 59;

async function openOnPhone(page: Page, path: string, width: number) {
  await page.setViewportSize({ width, height: 844 });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: STATUS_BAR, bottom: 34 } });
  await page.goto(path);
}

for (const width of [320, 390]) {
  test(`records and forms have Back in the top bar at ${width}px`, async ({ page }) => {
    const { tripAId } = JSON.parse(readFileSync(FIXTURES_FILE, "utf8")) as Fixtures;
    const bar = page.locator("header").first();
    const logo = bar.getByText("Hearth", { exact: true });

    await openOnPhone(page, "/contracts", width);
    await expect(logo).toBeVisible();
    await expect(bar.getByRole("link")).toHaveCount(0);
    const barHeight = (await bar.boundingBox())!.height;

    for (const [path, name, href] of [
      ["/products/new", "Back to Warranties", "/products"],
      // A page whose Back row has a wrapper of its own.
      [`/travel/${tripAId}`, "Back to Travel", "/travel"],
      [`/travel/${tripAId}/edit`, "Back to E2E Trip A", `/travel/${tripAId}`],
      ["/settings/users", "Back to Household settings", "/settings/household"],
      ["/inventory/new", "Back to Inventory", "/inventory"],
    ]) {
      await openOnPhone(page, path, width);
      const back = page.getByRole("link", { name, exact: true });
      // One link, in the bar: the separate row is gone.
      await expect(back).toHaveCount(1);
      await expect(bar.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
      await expect(logo).toBeHidden();
      await expect(bar.getByRole("button", { name: "Search" })).toBeVisible();
      expect((await back.boundingBox())!.y, path).toBeGreaterThanOrEqual(STATUS_BAR);
      const box = (await bar.boundingBox())!;
      expect(box.height, path).toBe(barHeight);
      // Nothing is left where the row was: main's 24px padding, then the page.
      const first = await page.locator("main h1").evaluate((h1) => {
        let top = h1;
        while (top.parentElement?.parentElement?.id !== "main") top = top.parentElement!;
        return top.getBoundingClientRect().top;
      });
      expect(Math.round(first - (box.y + box.height)), path).toBe(24);
    }
  });
}

test("Back in the top bar goes to the list, and the logo returns", async ({ page }) => {
  await openOnPhone(page, "/contracts/new", 390);
  await page.locator("header").getByRole("link", { name: "Back to Contracts" }).click();
  await expect(page).toHaveURL(/\/contracts$/);
  await expect(page.locator("header").getByText("Hearth", { exact: true })).toBeVisible();
  await expect(page.locator("header").getByRole("link")).toHaveCount(0);
});

test("Back works without scripts, as the row above the heading", async ({ browser }) => {
  const context = await browser.newContext({ storageState: ADMIN_AUTH_FILE, javaScriptEnabled: false, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto("/contracts/new");
  await expect(page.locator("header").getByText("Hearth", { exact: true })).toBeVisible();
  await page.locator("main").getByRole("link", { name: "Back to Contracts" }).click();
  await expect(page).toHaveURL(/\/contracts$/);
  await context.close();
});

test("moving to a form never paints the old Back row or the logo", async ({ page }) => {
  await openOnPhone(page, "/contracts", 390);
  // Looks at every frame from here on: with a Back link on the page, only the
  // top bar's may show.
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seenOnPhone: seen });
    const shown = (el: Element | null | undefined) => !!el && el.getClientRects().length > 0;
    const look = () => {
      const row = [...document.querySelectorAll("main a")].find((a) => a.textContent?.startsWith("Back to"));
      const logo = [...document.querySelectorAll("header span")].find((s) => s.textContent === "Hearth");
      if (row) seen.push(shown(row) || shown(logo) ? "old" : "bar");
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.locator('main a[href="/contracts/new"]').first().click();
  await expect(page.locator("header").getByRole("link", { name: "Back to Contracts" })).toBeVisible();
  await page.waitForTimeout(300);
  const seen = await page.evaluate(() => (window as Window & { seenOnPhone?: string[] }).seenOnPhone ?? []);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen).not.toContain("old");
});

test("the top bar's Back has a 44px tap area", async ({ page }) => {
  await openOnPhone(page, "/contracts/new", 320);
  const back = page.locator("header").getByRole("link", { name: "Back to Contracts" });
  await expect(back).toBeVisible();
  // What a tap 21.5px from the centre lands on, in each corner.
  const hits = await back.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
    return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([dx, dy]) => el.contains(document.elementFromPoint(x + dx * 21.5, y + dy * 21.5)));
  });
  expect(hits).toEqual([true, true, true, true]);
});

test("on desktop Back stays above the page heading", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/contracts/new");
  const back = page.getByRole("link", { name: "Back to Contracts" });
  await expect(back).toHaveCount(1);
  await expect(page.locator("main").getByRole("link", { name: "Back to Contracts" })).toBeVisible();
  const box = (await back.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual((await page.locator("main h1").boundingBox())!.y);
});
