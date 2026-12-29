import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

test.use({ storageState: ADMIN_AUTH_FILE });

// #944 — the server refuses the passwords people reach for first, and the
// account's own email address, wherever a new password is chosen.
test.describe("common passwords are refused (#944)", () => {
  test("adding a member with a common password or their own email keeps the form and says why", async ({ page }) => {
    await page.goto("/settings/users");
    const form = page.locator("form:has(#password)");

    await page.locator("#name").fill("Common Password Member");
    await page.locator("#email").fill("common-password@e2e.local");
    await page.locator("#password").fill("Password123");
    await form.locator("button[type=submit]").click();
    await expect(form).toContainText("That password is too common. Choose one that's harder to guess.");
    await expect(page.locator("#name")).toHaveValue("Common Password Member");

    await page.locator("#password").fill("Common-Password@e2e.local");
    await form.locator("button[type=submit]").click();
    await expect(form).toContainText("Your password can't be your email address.");

    await page.goto("/settings/users");
    await expect(page.locator("main")).not.toContainText("common-password@e2e.local");
  });
});
