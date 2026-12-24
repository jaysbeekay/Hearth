import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

test.use({ storageState: ADMIN_AUTH_FILE });

// #332 renamed the nav to "Policies & contracts" / "Purchases & warranties";
// #362 brought back "Contracts" / "Warranties". Global Search still
// recognises the older generic words ("policy", "purchase"…) and the current ones
// as meaning "show me that whole section" — not just literal field matches.
test("Global Search's old-term aliases surface every contract/product of that type, not just literal field matches", async ({
  page,
}) => {
  const stamp = Date.now();
  const contractTitle = `Alias Test Contract ${stamp}`;
  const productDescription = `Alias Test Product ${stamp}`;

  await page.goto("/contracts/new");
  await page.locator("#title").fill(contractTitle);
  await page.locator("#category").selectOption("OTHER");
  await page.locator("#provider").fill("Some Unrelated Provider Name");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);

  await page.goto("/products/new");
  await page.locator("#description").fill(productDescription);
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/products\/(?!new$)[^/]+$/);

  await page.goto("/dashboard");
  // The Search button opens GlobalSearch's dialog via a client-only event
  // listener that isn't wired up until React hydrates, so a click right
  // after goto() can land before it exists and silently no-op — retry
  // until the dialog is actually open (see 26-document-search.spec.ts).
  await expect(async () => {
    await page.locator("aside").getByRole("button", { name: "Search" }).click();
    await expect(page.getByRole("combobox")).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });

  // Old term "contract" finds the contract even though that literal word
  // appears nowhere in its title/provider.
  await page.getByRole("combobox").fill("contract");
  await expect(page.getByText(contractTitle)).toBeVisible();
  await expect(page.getByText(productDescription)).not.toBeVisible();

  // New term "policy" (the nav's new wording) does the same.
  await page.getByRole("combobox").fill("policy");
  await expect(page.getByText(contractTitle)).toBeVisible();

  // Old term "warranty" finds the product.
  await page.getByRole("combobox").fill("warranty");
  await expect(page.getByText(productDescription)).toBeVisible();
  await expect(page.getByText(contractTitle)).not.toBeVisible();
  // #940 — under the heading the navigation uses.
  const results = page.getByRole("listbox");
  await expect(results.getByText("Warranties", { exact: true })).toBeVisible();
  await expect(results.getByText("Products", { exact: true })).toHaveCount(0);

  // New term "purchase" does the same.
  await page.getByRole("combobox").fill("purchase");
  await expect(page.getByText(productDescription)).toBeVisible();
});
