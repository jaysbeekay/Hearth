import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

test.use({ storageState: ADMIN_AUTH_FILE });

// Overrides the read-only navigator.onLine property to always report false,
// on every page/navigation — exercises the app's own offline-queueing
// decision (`!navigator.onLine` in makeOfflineAwareAction) without blocking
// real network traffic, which would also break Next.js's client-side
// navigation and isn't what this spec is testing.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    // configurable, so a test can go back online.
    Object.defineProperty(window.navigator, "onLine", { get: () => false, configurable: true });
  });
});

// The offline banner appears just after the page loads and moves the list down,
// so a click before then can miss its link.
async function openOffline(page: Page, url: string) {
  await page.goto(url);
  await expect(page.getByText("You are offline and seeing saved data")).toBeVisible();
}

test("a contract created offline can be edited and discarded before it syncs", async ({ page }) => {
  await openOffline(page, "/contracts/new");
  await page.locator("#title").fill("Offline Pending Contract");
  await page.locator("#category").selectOption("OTHER");
  await page.locator("#provider").fill("Offline Provider");
  await page.locator("main button[type=submit]").click();

  await openOffline(page, "/contracts");
  await expect(page.getByText("Pending sync").first()).toBeVisible();
  await expect(page.getByText("Offline Pending Contract").first()).toBeVisible();

  // Edit: fields should prefill from the queued operation, and saving must
  // update it in place rather than enqueueing a second entry.
  await page.getByRole("link", { name: "Edit" }).first().click();
  await expect(page).toHaveURL(/pendingOpId=/);
  await expect(page.locator("#title")).toHaveValue("Offline Pending Contract");
  await expect(page.locator("#provider")).toHaveValue("Offline Provider");

  await page.locator("#provider").fill("Edited Offline Provider");
  await page.locator("main button[type=submit]").click();
  await expect(page).toHaveURL(/\/contracts$/);
  await expect(page.getByText("Edited Offline Provider").first()).toBeVisible();
  await expect(page.getByText("Pending sync")).toHaveCount(1);

  // Discard: removes the queued operation with no server-side row ever created.
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Discard" }).first().click();
  await expect(page.getByText("Pending sync")).toHaveCount(0);

  await openOffline(page, "/contracts?q=Offline");
  await expect(page.locator("body")).toContainText("No contracts match your search");
});

test("a file added while editing a contract that hasn't synced is staged with it", async ({ page }) => {
  await openOffline(page, "/contracts/new");
  await page.locator("#title").fill("Offline Contract With File");
  await page.locator("#category").selectOption("OTHER");
  await page.locator("#provider").fill("Offline Provider");
  await page.locator("main button[type=submit]").click();

  await openOffline(page, "/contracts");
  await page.getByRole("link", { name: "Edit" }).first().click();
  await expect(page.locator("#title")).toHaveValue("Offline Contract With File");
  await page.locator("input[type=file][name=file]").setInputFiles({
    name: "added-later.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF"),
  });
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/\/contracts$/);
  // The banner counts the new file without a reload.
  await expect(page.getByText(/\(1 file, /)).toBeVisible();

  const synced = page.waitForResponse((response) => response.url().endsWith("/api/sync"));
  await page.evaluate(() => {
    Object.defineProperty(window.navigator, "onLine", { get: () => true, configurable: true });
    window.dispatchEvent(new Event("online"));
  });
  expect((await synced).ok()).toBe(true);

  await openOffline(page, "/contracts?q=Offline+Contract+With+File");
  await page.getByRole("link", { name: /Offline Contract With File/ }).first().click();
  await expect(page.getByText("added-later.pdf").first()).toBeVisible();
});
