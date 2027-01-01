import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";
import { openTestDb } from "../db";
import { textPdfBytes } from "../textPdf";

// #380 — what a household sees once Items are switched on: Items in the
// navigation, the Warranty and Inventory pages leading to the Item pages,
// and an Item added, listed, opened and deleted through its own pages. The
// switch is a stored setting nothing in the app turns on yet, so this spec
// sets it for its own tests and takes it, and what it added, away again.
test.use({ storageState: ADMIN_AUTH_FILE });
test.describe.configure({ mode: "serial" });

const NAME = "Switched-on kettle";
// An Item as the stage leaves one made from a Warranty: it carries the Warranty's old id.
const OLD = { name: "Switched-on old warranty", itemId: "e2e-item-from-warranty", productId: "e2e-old-warranty" };

const SCANNED = "Switched-on scanned toaster";
const OFFLINE = "Switched-on offline lamp";
const PENDING = "Switched-on pending toaster";

// #458 — a Contract left in the retired Warranty category.
const COVER = { id: "e2e-warranty-contract", title: "Switched-on dishwasher cover" };

const CLEAN_UP = [NAME, OLD.name, SCANNED, OFFLINE, PENDING, COVER.title].flatMap((name) => [
  { sql: `DELETE FROM extraction_review_fields WHERE itemId IN (SELECT id FROM items WHERE description = ?)`, args: [name] },
  { sql: `DELETE FROM item_documents WHERE itemId IN (SELECT id FROM items WHERE description = ?)`, args: [name] },
  { sql: `DELETE FROM warranties WHERE itemId IN (SELECT id FROM items WHERE description = ?)`, args: [name] },
  { sql: `DELETE FROM items WHERE description = ?`, args: [name] },
  { sql: `DELETE FROM contracts WHERE title = ?`, args: [name] },
]);

async function run(statements: { sql: string; args?: string[] }[]) {
  const db = openTestDb();
  try {
    for (const statement of statements) await db.execute({ sql: statement.sql, args: statement.args ?? [] });
  } finally {
    db.close();
  }
}

test.beforeAll(async () => {
  await run([
    // A run that failed part-way (CI retries once) may have left its rows behind.
    ...CLEAN_UP,
    {
      sql: `INSERT INTO items (id, description, createdById, legacyProductId, updatedAt)
            SELECT ?, ?, id, ?, ? FROM users ORDER BY createdAt LIMIT 1`,
      args: [OLD.itemId, OLD.name, OLD.productId, new Date().toISOString()],
    },
    {
      sql: `INSERT INTO contracts (id, title, category, provider, endDate, cost, createdById, updatedAt)
            SELECT ?, ?, 'WARRANTY', 'Appliance shop', ?, 149, id, ? FROM users ORDER BY createdAt LIMIT 1`,
      args: [COVER.id, COVER.title, "2099-06-01T00:00:00.000Z", new Date().toISOString()],
    },
    {
      sql: `INSERT INTO app_settings ("key", "value", "encrypted", "updatedAt") VALUES ('items.canonical', '1', 0, ?)
            ON CONFLICT ("key") DO UPDATE SET "value" = '1'`,
      args: [new Date().toISOString()],
    },
  ]);
});

test.afterAll(async () => {
  await run([{ sql: `DELETE FROM app_settings WHERE "key" = 'items.canonical'` }, ...CLEAN_UP]);
});

test("the navigation shows Items, and the old pages lead to the Item pages", async ({ page }) => {
  await page.goto("/dashboard");
  const nav = page.getByRole("navigation").filter({ visible: true }).first();
  await expect(nav.getByRole("link", { name: "Items", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Warranties", exact: true })).toHaveCount(0);

  await page.goto("/products");
  await expect(page).toHaveURL(/\/items$/);
  await page.goto("/inventory");
  await expect(page).toHaveURL(/\/items$/);
  await page.goto("/products/new");
  await expect(page).toHaveURL(/\/items\/new\?warranty=1$/);
  await expect(page.getByRole("checkbox", { name: "This item has a warranty" })).toBeChecked();
  await page.goto("/inventory/new");
  await expect(page).toHaveURL(/\/items\/new$/);

  // An old filter link arrives as the filter the Item list reads.
  await page.goto("/products?expiring=30");
  await expect(page).toHaveURL(/\/items\?due=soon$/);

  // A record's old page and edit form lead to the Item made from it.
  await page.goto(`/products/${OLD.productId}`);
  await expect(page).toHaveURL(new RegExp(`/items/${OLD.itemId}$`));
  await expect(page.getByRole("heading", { name: OLD.name })).toBeVisible();
  await page.goto(`/products/${OLD.productId}/edit`);
  await expect(page).toHaveURL(new RegExp(`/items/${OLD.itemId}/edit$`));
  await page.goto("/inventory/no-such-record");
  await expect(page).toHaveURL(/\/items$/);
});

test("an Item with a Warranty is added, listed, opened and deleted", async ({ page }) => {
  await page.goto("/items/new?warranty=1");
  // The form needs the page's scripts (#609).
  await expect(page.locator('main button[type="submit"]').last()).toBeEnabled();
  await page.locator("#description").fill(NAME);
  await page.locator("#warrantyEndDate").fill("2031-05-01");
  await page.getByRole("button", { name: "Add item" }).click();
  await expect(page).toHaveURL(/\/items\/(?!new)[^/?]+$/);
  await expect(page.getByRole("heading", { name: NAME })).toBeVisible();
  const itemUrl = page.url();

  // The dashboard counts Items, and its missing-details row opens the Items list.
  await page.goto("/dashboard");
  await expect(page.locator('main a[href="/items"]').filter({ hasText: /^\d+ items?$/ })).toBeVisible();
  await expect(page.locator('main a[href="/items?missing=details"]').first()).toBeVisible();
  // Add offers one entry for an Item, in place of a Warranty and an Inventory item.
  // The Add sheet opens from the page's scripts: a click before they load does nothing.
  await page.waitForLoadState("networkidle");
  await page.getByRole("main").getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("link", { name: /An item/ })).toHaveAttribute("href", "/items/new");
  await expect(page.getByRole("link", { name: /A warranty/ })).toHaveCount(0);
  await page.goto("/documents");
  await expect(page.getByText("Documents you've saved to a contract, item, or other record.")).toBeVisible();

  await page.goto("/items");
  const row = page.getByRole("link", { name: new RegExp(NAME) }).filter({ visible: true }).first();
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(itemUrl);

  // #355 — Archive takes it off the list into the Archived section; Restore brings it back.
  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.getByTestId("archived-notice")).toContainText("Archived on");
  await page.goto("/items");
  const archived = page.getByTestId("archived-section");
  await archived.locator("summary").click();
  await expect(archived.getByRole("link", { name: new RegExp(NAME) })).toBeVisible();
  await expect(page.getByRole("link", { name: new RegExp(NAME) }).filter({ visible: true })).toHaveCount(1);
  // A search of the list still finds it, with the section already open.
  await page.goto(`/items?q=${encodeURIComponent(NAME)}`);
  await expect(page.getByTestId("archived-section").getByRole("link", { name: new RegExp(NAME) })).toBeVisible();
  await page.goto(itemUrl);
  await page.getByTestId("archived-notice").getByRole("button", { name: "Restore" }).click();
  await expect(page.getByTestId("archived-notice")).toHaveCount(0);

  await page.getByRole("button", { name: "More actions", exact: true }).click();
  await page.getByRole("dialog", { name: "More actions", exact: true }).getByRole("button", { name: "Delete" }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await page.waitForURL(/\/items$/);
  await expect(page.getByRole("link", { name: new RegExp(NAME) }).filter({ visible: true })).toHaveCount(0);
});

test("a scanned Item can be saved for later review, and waits on Quick check", async ({ page }) => {
  await page.goto("/items/new?warranty=1");
  await expect(page.locator('main button[type="submit"]').last()).toBeEnabled();
  await page.locator("#description").fill(SCANNED);
  const receipt = { name: "receipt.pdf", mimeType: "application/pdf", buffer: textPdfBytes(["Tax invoice", "Serial number: SN-778899", "Total AUD 89.00"]) };
  await page.locator('input[type="file"]').first().setInputFiles(receipt);
  await expect(page.getByRole("list", { name: "Auto-filled fields" })).toBeVisible();

  await page.getByRole("button", { name: "Save for later review" }).click();
  await expect(page).toHaveURL(/\/items\/(?!new)[^/?]+$/);
  // The Item's Document can be shared by link, like any other record's.
  await page.getByRole("button", { name: "More actions for receipt.pdf" }).click();
  await expect(page.getByRole("dialog", { name: "More actions for receipt.pdf" }).getByText("Share", { exact: true })).toBeVisible();
  await page.goto("/review");
  await expect(page.getByRole("region", { name: SCANNED })).toBeVisible();
});

test("an Item added while offline waits on the list, and is saved on reconnecting", async ({ page, context }) => {
  await page.goto("/items/new");
  await expect(page.locator('main button[type="submit"]').last()).toBeEnabled();
  await page.locator("#description").fill(OFFLINE);
  await context.setOffline(true);
  // Reconnecting sends the queue; leaving the page before the answer would cut it off.
  const synced = page.waitForResponse((response) => response.url().includes("/api/sync"));
  try {
    await page.getByRole("button", { name: "Add item" }).click();
    await expect(page.getByText("Saved offline. It will sync when you reconnect.").first()).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  expect((await synced).ok()).toBe(true);
  await page.goto("/items");
  await expect(page.getByRole("link", { name: new RegExp(OFFLINE) }).filter({ visible: true }).first()).toBeVisible();
});

test("an Item waiting to sync keeps its warranty when it is edited before syncing", async ({ page }) => {
  // As spec 08: the app's own offline decision, without cutting the network.
  await page.addInitScript(() => {
    Object.defineProperty(window.navigator, "onLine", { get: () => false });
  });
  await page.goto("/items/new");
  await page.waitForLoadState("networkidle");
  await page.locator("#description").fill(PENDING);
  await page.getByLabel("This item has a warranty").check();
  await page.locator("#warrantyEndDate").fill("2031-05-01");
  await page.getByRole("button", { name: "Add item" }).click();
  // Leaving before the queue has the change would lose it.
  await expect(page.getByText("Saved offline. It will sync when you reconnect.").first()).toBeVisible();

  await page.goto("/items");
  await expect(page.getByText("Pending sync").first()).toBeVisible();
  for (const description of [`${PENDING} edited`, `${PENDING} again`]) {
    await page.getByRole("link", { name: "Edit" }).first().click();
    await expect(page).toHaveURL(/pendingOpId=/);
    await expect(page.getByLabel("This item has a warranty")).toBeChecked();
    await expect(page.locator("#warrantyEndDate")).toHaveValue("2031-05-01");
    await page.locator("#description").fill(description);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page).toHaveURL(/\/items$/);
  }

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Discard" }).first().click();
  await expect(page.getByText("Pending sync")).toHaveCount(0);
});

test("a Warranty contract is flagged, and moves to an Item in one click (#458)", async ({ page }) => {
  await page.goto("/dashboard");
  const row = page.getByRole("link", { name: /1 contract looks like a warranty/ });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(/\/contracts\?category=WARRANTY/);
  await page.getByRole("link", { name: new RegExp(COVER.title) }).first().click();

  const notice = page.getByTestId("warranty-contract-notice");
  await expect(notice).toContainText("This looks like a warranty");
  await notice.getByRole("button", { name: "Move to items" }).click();

  // It opens as an Item with a Warranty, and the Contract is in Recently deleted.
  await expect(page).toHaveURL(/\/items\/[^/]+$/);
  await expect(page.getByRole("heading", { name: COVER.title })).toBeVisible();
  await expect(page.getByText("Appliance shop").first()).toBeVisible();
  await page.goto("/settings/trash");
  await expect(page.getByText(COVER.title).first()).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: /looks like a warranty/ })).toHaveCount(0);
});
