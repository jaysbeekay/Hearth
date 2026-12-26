import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";
import { withModuleOff } from "../modules";

test.use({ storageState: ADMIN_AUTH_FILE });

// #241 — an Inventory item can register its warranty against a Product
// (Warranty) record, visible from both sides, via a real FK
// (InventoryItem.warrantyProductId -> Product) rather than a free-text ID.
test.describe.serial("Inventory warranty linking", () => {
  let productId: string;
  // Set fresh in beforeAll (not a module-level const) — CI retries a
  // failed test once, re-running this whole serial group from the start
  // inside the *same* worker process, where a module-level const would
  // stay stale across the retry. beforeAll re-runs on every attempt, so
  // this is guaranteed fresh even then; without it, a retry after a
  // mid-group failure would collide with records the aborted first
  // attempt already created, breaking every locator below with a
  // strict-mode "resolved to 2 elements" violation instead of the real
  // assertion.
  let warrantyName: string;
  let itemName: string;
  test.beforeAll(() => {
    const stamp = Date.now();
    warrantyName = `Warranty Link Test Warranty ${stamp}`;
    itemName = `Warranty Link Test Item ${stamp}`;
  });

  test("enable the Inventory module", async ({ page }) => {
    await page.goto("/settings/modules");
    const row = page.locator("li", { hasText: "Inventory" });
    await expect(row).toBeVisible();

    if (await row.getByRole("button", { name: "Enable" }).count()) {
      await row.getByRole("button", { name: "Enable" }).click();
      await expect(page.locator("body")).toContainText("Module enabled.");
    }
  });

  test("create a warranty", async ({ page }) => {
    await page.goto("/products/new");
    await page.locator("#description").fill(warrantyName);
    await page.locator("main button[type=submit]").click();
    await page.waitForURL(/\/products\/(?!new$)[^/]+$/);

    productId = new URL(page.url()).pathname.split("/").pop()!;
    expect(productId).toBeTruthy();
  });

  test("create an inventory item linking that warranty", async ({ page }) => {
    await page.goto("/inventory/new");
    await page.locator("#label").fill(itemName);
    await page.locator("label", { hasText: "Warranty registered" }).locator("input").check();
    await page
      .locator("#warrantyProductId")
      .selectOption({ label: warrantyName });
    await page.getByRole("button", { name: "Add item" }).click();
    await page.waitForURL(/\/inventory\/(?!new$)[^/]+$/);

    await expect(page.locator("body")).toContainText(itemName);
  });

  test("the linked warranty shows the inventory item back-reference", async ({ page }) => {
    await page.goto(`/products/${productId}`);
    await expect(page.getByText("Linked to")).toBeVisible();
    await expect(page.getByText(itemName)).toBeVisible();
    await expect(page.getByText("Item with this warranty", { exact: true })).toBeVisible();
  });

  // #1030 — an Inventory item is not shown on the Warranty while Inventory is off.
  test("the warranty shows no inventory item while Inventory is off", async ({ page }) => {
    await withModuleOff(page, "Inventory", async () => {
      await page.goto(`/products/${productId}`);
      await expect(page.getByRole("heading", { name: warrantyName })).toBeVisible();
      await expect(page.getByText(itemName)).toHaveCount(0);
      await expect(page.getByText("Linked to")).toHaveCount(0);
    });
    await page.goto(`/products/${productId}`);
    await expect(page.getByText(itemName)).toBeVisible();
  });

  test("deleting the warranty clears the inventory item's link instead of orphaning it", async ({
    page,
  }) => {
    await page.goto(`/products/${productId}`);
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
    await page.waitForURL(/\/products$/);

    // Permanently delete from Trash so the FK's SetNull actually fires
    // (soft-delete alone leaves the row, and the link, intact).
    await page.goto("/settings/trash");
    const row = page.locator("li", { hasText: warrantyName });
    await row.getByRole("button", { name: "Delete permanently" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete permanently" })
      .click();
    await expect(page.locator("body")).not.toContainText(warrantyName);

    await page.goto("/inventory");
    const itemLink = page.locator("a", { hasText: itemName });
    await itemLink.click();
    await page.waitForURL(/\/inventory\/[^/]+$/);
    await expect(page.locator("body")).toContainText(itemName);
  });
});
