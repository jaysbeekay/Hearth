import { test, expect, type Locator } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

// #859: on a phone, the role menu in Settings > Members was squeezed until the
// chosen role couldn't be read.
test.use({ storageState: ADMIN_AUTH_FILE });

/** How many px the chosen option's text needs beyond what the menu shows; 0 or less when it fits. */
const cutOff = (menu: Locator) =>
  menu.evaluate((el: HTMLSelectElement) => {
    const style = getComputedStyle(el);
    const context = document.createElement("canvas").getContext("2d")!;
    context.font = style.font;
    const text = context.measureText(el.selectedOptions[0]?.text ?? "").width;
    return Math.ceil(text - (el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)));
  });

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("each member's role is readable (#859)", async ({ page }) => {
    await page.goto("/settings/users");
    const menu = page.getByLabel(/^Role for /).first();
    for (const role of ["MEMBER", "ADMIN", "READONLY"]) {
      await menu.selectOption(role);
      expect.soft(await cutOff(menu), role).toBeLessThanOrEqual(0);
    }
  });

  test("the member list fits without scrolling sideways (#859)", async ({ page }) => {
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto("/settings/users");
      const menu = page.getByLabel(/^Role for /).first();
      for (const role of ["MEMBER", "ADMIN", "READONLY"]) {
        await menu.selectOption(role);
        // Edges, not the list's scrollWidth: that counts the 4px of invisible
        // tap area around the Remove icon, at every width.
        const past = await page.locator("ul[data-focus-list]").evaluate((list) => {
          const right = (el: Element) => el.getBoundingClientRect().right;
          return Math.max(...[...list.querySelectorAll("select, button, p")].map(right)) - right(list);
        });
        expect.soft(past, `${role} at ${width}px`).toBeLessThanOrEqual(0);
        const pageExtra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        expect.soft(pageExtra, `page, ${role} at ${width}px`).toBeLessThanOrEqual(0);
        expect.soft(await cutOff(menu), `${role} at ${width}px`).toBeLessThanOrEqual(0);
      }
    }
  });

  test("the menus on the other settings pages show their choice", async ({ page }) => {
    for (const path of ["", "/ai", "/backups", "/household", "/ingestion", "/integrations", "/reminders", "/users"]) {
      await page.goto(`/settings${path}`);
      for (const menu of await page.locator("main select:visible").all()) {
        expect.soft(await cutOff(menu), `${path} ${await menu.getAttribute("name")}`).toBeLessThanOrEqual(0);
      }
    }
  });
});

test("on a desktop the role menu stays on the member's row (#859)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/settings/users");
  const row = page.locator("li[data-focus-row]", { has: page.getByLabel(/^Role for /) }).first();
  const name = await row.locator("p").first().boundingBox();
  const menu = await row.getByLabel(/^Role for /).boundingBox();
  expect(menu!.x).toBeGreaterThan(name!.x + name!.width);
  expect(menu!.height).toBe(36);
});

test("the role menu moves under the name when the list is narrower than 512px (#859)", async ({ page }) => {
  const list = page.locator("ul[data-focus-list]");
  const row = page.locator("li[data-focus-row]", { has: page.getByLabel(/^Role for /) }).first();
  for (const [width, below] of [[840, true], [860, false]] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/settings/users");
    // Checks the viewport is still on the side of the switch it stands for.
    expect((await list.boundingBox())!.width < 512, `${width}px`).toBe(below);
    const name = await row.locator("p").first().boundingBox();
    const menu = await row.getByLabel(/^Role for /).boundingBox();
    expect(menu!.y >= name!.y + name!.height, `${width}px`).toBe(below);
    expect(await cutOff(row.getByLabel(/^Role for /)), `${width}px`).toBeLessThanOrEqual(0);
  }
});
