import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

// #204 — one Add sheet, opened from any page: the sidebar on a desktop, the
// top bar on a phone. Every blank-form choice reaches a form or the page
// that asks which parent record it belongs to.
test.use({ storageState: ADMIN_AUTH_FILE });

test.describe("on a desktop", () => {
  test("Add opens from a page other than the dashboard, and Escape returns focus", async ({ page }) => {
    await page.goto("/contracts");
    await page.waitForLoadState("networkidle");
    const add = page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Add", exact: true });
    await add.click();
    const sheet = page.getByRole("dialog", { name: "What are you adding?" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("link", { name: /Upload a document/ })).toHaveAttribute("href", "/import?from=%2Fcontracts");
    await expect(sheet.getByRole("link", { name: /Scan a barcode/ })).toBeVisible();
    // The page behind is kept.
    await expect(page).toHaveURL(/\/contracts$/);

    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(add).toBeFocused();
  });

  test("going back a page closes the sheet", async ({ page }) => {
    await page.goto("/documents");
    await page.goto("/contracts");
    await page.waitForLoadState("networkidle");
    await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Add", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "What are you adding?" });
    await expect(sheet).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/documents$/);
    await expect(sheet).toHaveCount(0);
    // And it stays closed on the way back to the page it was opened on.
    await page.goForward();
    await expect(page).toHaveURL(/\/contracts$/);
    await page.waitForLoadState("networkidle");
    await expect(sheet).toHaveCount(0);
  });

  test("a blank form opens, and Add is not offered on the form", async ({ page }) => {
    await page.goto("/calendar");
    await page.waitForLoadState("networkidle");
    const add = page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Add", exact: true });
    await add.click();
    await page.getByRole("dialog").getByRole("link", { name: /A contract/ }).click();
    await expect(page).toHaveURL(/\/contracts\/new$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(add).toHaveCount(0);
  });

  test("a nested record asks for its parent, then opens its form", async ({ page }) => {
    await page.goto("/documents");
    await page.waitForLoadState("networkidle");
    await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "Add", exact: true }).click();
    await page.getByRole("dialog").getByRole("link", { name: /A trip booking/ }).click();
    // With one trip the form opens straight away; with several, the trip is chosen first.
    const chooser = page.getByText("Which trip is it for?");
    const form = page.getByRole("heading", { name: "Add a segment" });
    await expect(chooser.or(form)).toBeVisible();
    if (await chooser.isVisible()) await page.getByRole("link", { name: "E2E Trip A" }).first().click();
    await expect(page).toHaveURL(/\/travel\/[^/]+\/segments\/new$/);
    await expect(page.getByRole("heading", { name: "Add a segment" })).toBeVisible();
  });

  test("Scan a barcode opens the form with the scanner ready", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && /hydrat/i.test(message.text())) errors.push(message.text());
    });
    await page.goto("/products/new?scan=1");
    await page.waitForLoadState("networkidle");
    await expect(page.getByText(/camera/i).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel" }).first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("an unknown kind of record is not found", async ({ page }) => {
    const response = await page.goto("/add/nonsense");
    expect(response?.status()).toBe(404);
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

  test("Add is in the top bar, and the camera is two taps away", async ({ page }) => {
    await page.goto("/contracts");
    await page.waitForLoadState("networkidle");
    const add = page.getByRole("banner").getByRole("button", { name: "Add", exact: true });
    await add.click();
    const sheet = page.getByRole("dialog", { name: "What are you adding?" });
    await expect(sheet).toBeVisible();
    // The second tap: the label opens the phone's camera.
    await expect(sheet.getByText("Take photo")).toBeVisible();
    await expect(sheet.locator('input[type="file"][capture="environment"]')).toHaveAttribute("accept", "image/*");
    await expect(sheet.getByRole("link", { name: /A contract/ })).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await expect(add).toBeFocused();
  });

  test("Add is not offered on a create screen or on Upload", async ({ page }) => {
    for (const path of ["/contracts/new", "/import"]) {
      await page.goto(path);
      await expect(page.getByRole("banner").getByRole("button", { name: "Search" })).toBeVisible();
      await expect(page.getByRole("banner").getByRole("button", { name: "Add", exact: true })).toHaveCount(0);
    }
  });
});
