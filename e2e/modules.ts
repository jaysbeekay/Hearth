import { expect, type Page } from "@playwright/test";

async function setModule(page: Page, name: string, action: "Enable" | "Disable") {
  await page.goto("/settings/modules");
  const row = page.locator("li", { hasText: name });
  await row.getByRole("button", { name: action }).click();
  await expect(page.locator("body")).toContainText(action === "Enable" ? "Module enabled." : "Module disabled.");
}

/**
 * Runs `check` with a module (by its name on Household settings → Modules)
 * switched off, then switches it back on, whether or not the check passed,
 * so the specs that follow find it as they left it.
 * A test that times out closes the page before the module is back on; each
 * group that uses this starts by switching its module on, which covers that.
 */
export async function withModuleOff(page: Page, name: string, check: () => Promise<void>) {
  await setModule(page, name, "Disable");
  try {
    await check();
  } finally {
    await setModule(page, name, "Enable");
  }
}
