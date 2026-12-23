import { test, expect, type Page } from "@playwright/test";
import { createClient } from "@libsql/client";
import { ADMIN_AUTH_FILE, DATABASE_URL } from "../env";

// #860: the saved message covered the "Save changes" bar in Settings, so
// saving again meant waiting for it to go or closing it first.
test.use({ storageState: ADMIN_AUTH_FILE });

/** Shows a message, once the page is ready to (before it hydrates, nothing listens). */
async function showMessage(page: Page) {
  await expect(async () => {
    await page.evaluate(() => {
      if (document.querySelector("[data-toast]")) return;
      window.dispatchEvent(new CustomEvent("hearth:toast", { detail: { message: "Saved for the test." } }));
    });
    await expect(page.locator("[data-toast]")).toHaveCount(1, { timeout: 500 });
  }).toPass({ timeout: 15_000 });
}

/** Shows a message and checks that it sits on screen, clear of the save bar. */
async function expectToastClearOfBar(page: Page, where: string) {
  await showMessage(page);
  const toast = page.locator("[data-toast]");
  const toastBox = (await toast.boundingBox())!;
  const bar = (await page.getByRole("region", { name: "Unsaved changes" }).boundingBox())!;
  const above = toastBox.y + toastBox.height <= bar.y;
  const below = toastBox.y >= bar.y + bar.height;
  const beside = toastBox.x >= bar.x + bar.width;
  expect.soft(above || below || beside, where).toBe(true);
  expect.soft(toastBox.y, where).toBeGreaterThan(0);
  await toast.getByRole("button", { name: "Dismiss" }).click();
  await expect(toast).toHaveCount(0);
}

/** Gives the household an Assistant, as specs 57 and 60 do through Settings, without a server behind it. */
async function turnAssistantOn() {
  const db = createClient({ url: DATABASE_URL });
  try {
    for (const [key, value] of [["assistant.enabled", "true"], ["chat.provider", "OLLAMA"]]) {
      await db.execute({
        sql: "INSERT INTO app_settings (key, value, encrypted, updatedAt) VALUES (?, ?, 0, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        args: [key, value, new Date().toISOString()],
      });
    }
  } finally {
    db.close();
  }
}

const PAGES = ["", "/ai", "/backups", "/household", "/ingestion", "/integrations", "/reminders"];

for (const [name, use] of [
  ["a desktop", { viewport: { width: 1280, height: 800 } }],
  ["a tablet", { viewport: { width: 768, height: 1024 } }],
  ["a phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
] as const) {
  test.describe(`on ${name}`, () => {
    test.use(use);

    test("a message never covers the save bar (#860)", async ({ page }) => {
      for (const path of PAGES) {
        await page.goto(`/settings${path}`);
        await page.getByRole("region", { name: "Unsaved changes" }).waitFor();
        await expectToastClearOfBar(page, `/settings${path} at the top`);
        await page.evaluate(() => { window.scrollTo(0, document.documentElement.scrollHeight); });
        await expectToastClearOfBar(page, `/settings${path} at the end`);
      }
    });
  });
}

test("beside the open Assistant panel, a message covers neither it nor the save bar (#860)", async ({ page }) => {
  await turnAssistantOn();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/settings/reminders");
  const panel = page.getByRole("complementary", { name: "Assistant" });
  await expect(async () => {
    await page.getByRole("button", { name: "Open assistant panel" }).click({ timeout: 1000 });
    await expect(panel).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  await showMessage(page);
  const toast = (await page.locator("[data-toast]").boundingBox())!;
  expect(toast.x + toast.width).toBeLessThanOrEqual((await panel.boundingBox())!.x);
  await expectToastClearOfBar(page, "with the panel open");
});

test("a second save doesn't wait for the first one's message (#860)", async ({ page }) => {
  await page.goto("/settings/reminders");
  const topic = page.locator("#ntfyTopic");
  const original = await topic.inputValue();
  const save = page.getByRole("button", { name: "Save changes" });
  const bar = page.getByRole("region", { name: "Unsaved changes" });
  try {
    for (const suffix of ["one", "two"]) {
      await expect(async () => {
        await topic.fill(`e2e-toast-${suffix}`);
        await expect(save).toBeEnabled({ timeout: 1000 });
      }).toPass({ timeout: 15_000 });
      if (suffix === "two") await expect(page.locator("[data-toast]")).toHaveCount(1);
      // Without waiting: Playwright would otherwise hold the click until the
      // message has gone.
      const box = (await save.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(bar).toContainText("No unsaved changes.");
    }
    await page.reload();
    await expect(topic).toHaveValue("e2e-toast-two");
  } finally {
    await page.goto("/settings/reminders");
    await expect(async () => {
      await topic.fill(original);
      await expect(save).toBeEnabled({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    await save.click();
    await expect(bar).toContainText("No unsaved changes.");
  }
});

test("an ordinary page keeps its messages in the corner (#860)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/contracts");
  await page.locator("h1").first().waitFor();
  await showMessage(page);
  const box = (await page.locator("[data-toast]").boundingBox())!;
  expect(800 - (box.y + box.height)).toBe(24);
});
