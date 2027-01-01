import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE, MEMBER_AUTH_FILE } from "../env";

// #380 — the admin's Move to items screen. The move itself can't be undone,
// so this spec stops at the refusal it gives before a backup is confirmed;
// the move is tested in tests/unit/item-move-action.test.ts.
test.describe("as an admin", () => {
  test.use({ storageState: ADMIN_AUTH_FILE });

  test("Household settings leads to the screen, which won't start without a backup confirmed", async ({ page }) => {
    await page.goto("/settings/household");
    await page.getByRole("link", { name: /Move to items/ }).click();
    await expect(page.getByRole("heading", { name: "Move to items", level: 1 })).toBeVisible();
    await expect(page.getByText(/Warranties to move: \d+/)).toBeVisible();

    await page.getByRole("button", { name: "Move to items" }).click();

    await expect(page.getByText("Confirm that you have a backup first.", { exact: false }).first()).toBeVisible();
    await page.goto("/dashboard");
    const nav = page.getByRole("navigation").filter({ visible: true }).first();
    await expect(nav.getByRole("link", { name: "Warranties", exact: true })).toBeVisible();
  });
});

test.describe("as a member", () => {
  test.use({ storageState: MEMBER_AUTH_FILE });

  test("a member isn't offered the move, and the screen sends them back to Settings", async ({ page }) => {
    await page.goto("/settings/household");
    await expect(page.getByRole("heading", { name: "Household settings", level: 1 })).toBeVisible();
    await expect(page.getByText("Move to items")).toHaveCount(0);
    await page.goto("/settings/items-move");
    await expect(page).toHaveURL(/\/settings$/);
  });
});
