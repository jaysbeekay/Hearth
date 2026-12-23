import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

test.use({ storageState: ADMIN_AUTH_FILE });

// #905 — every current currency is offered, and an amount with three decimals
// (Kuwaiti dinar) can be typed, saved, shown and edited.
test("a warranty in a three-decimal currency keeps its price", async ({ page }) => {
  const hydrationErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /hydrat/i.test(message.text())) hydrationErrors.push(message.text());
  });

  await page.goto("/products/new");
  const currency = page.locator("#currency");
  await expect(currency.locator("optgroup")).toHaveCount(2);
  await expect(currency.locator("option")).toHaveCount(154);
  await currency.selectOption({ label: "KWD — Kuwaiti Dinar" });
  await page.locator("#description").fill("Dinar kettle");
  await page.locator("#price").fill("12.345");
  await page.locator('form:has(#description) button[type="submit"]').click();

  await page.waitForURL(/\/products\/(?!new$)[^/]+$/);
  await expect(page.locator("main")).toContainText(/KWD\s12\.345/);

  await page.goto(`${page.url()}/edit`);
  await expect(page.locator("#currency")).toHaveValue("KWD");
  await expect(page.locator("#price")).toHaveValue("12.345");
  expect(hydrationErrors).toEqual([]);
});
