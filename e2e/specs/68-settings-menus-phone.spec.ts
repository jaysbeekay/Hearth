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
