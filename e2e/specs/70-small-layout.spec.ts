import { test, expect, type Locator, type Page } from "@playwright/test";
import { createClient } from "@libsql/client";
import { ADMIN_AUTH_FILE, DATABASE_URL } from "../env";
import { turnWebhooksOff } from "../webhooks";

test.use({ storageState: ADMIN_AUTH_FILE });

/** #886: the button is in its card's top-right corner and covers none of the text. */
async function expectInCorner(card: Locator, button: Locator, text: Locator) {
  await expect(button).toBeVisible();
  const [outer, x] = [(await card.boundingBox())!, (await button.boundingBox())!];
  // right-2 and top-2, inside a 1px border.
  expect(Math.round(outer.x + outer.width - (x.x + x.width))).toBe(9);
  expect(Math.round(x.y - outer.y)).toBe(9);
  // The text starts at the card's own padding, not on a row below the button.
  const words = await text.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const { top, right } = range.getBoundingClientRect();
    return { top, right };
  });
  expect(words.top - outer.y).toBeLessThan(30);
  expect(words.right).toBeLessThanOrEqual(x.x);
}

for (const width of [320, 390, 1280]) {
  test(`close buttons sit in their card's corner at ${width}px (#886)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });

    await page.goto("/calendar?welcome=1");
    const banner = page.getByRole("status").filter({ hasText: "of this household" });
    await expectInCorner(banner, page.getByRole("button", { name: "Dismiss welcome" }), banner.locator("p").first());

    // The getting-started card needs a household with no Contracts,
    // Warranties or Reminder channel, so hide the suite's (a date nothing else uses), then restore.
    const hidden = "2098-01-01T00:00:00.000+00:00";
    const db = createClient({ url: DATABASE_URL });
    const restoreWebhooks = await turnWebhooksOff(db);
    try {
      for (const table of ["contracts", "products"]) {
        await db.execute({ sql: `UPDATE ${table} SET deletedAt = ? WHERE deletedAt IS NULL`, args: [hidden] });
      }
      await page.goto("/dashboard");
      const heading = page.getByRole("heading", { name: "Add your first document" });
      const card = page.locator("section", { has: heading });
      await expectInCorner(card, page.getByRole("button", { name: "Dismiss getting-started checklist" }), heading);
    } finally {
      for (const table of ["contracts", "products"]) {
        await db.execute({ sql: `UPDATE ${table} SET deletedAt = NULL WHERE deletedAt = ?`, args: [hidden] });
      }
      await restoreWebhooks();
      db.close();
    }
  });
}

/** Each bottom bar tab's box, what shows of its label and, on More, the Inbox count's box. */
function bottomBar(page: Page) {
  return page.locator("nav.fixed").evaluate((nav) =>
    [...nav.children].map((tab) => {
      const walker = document.createTreeWalker(tab, NodeFilter.SHOW_TEXT, (n) => (n.textContent === "99+" ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
      const text = walker.nextNode()!;
      const range = document.createRange();
      range.selectNodeContents(text);
      const plain = (r?: DOMRect) => r && { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
      const whole = plain(range.getBoundingClientRect())!;
      const holder = text.parentElement!.getBoundingClientRect();
      const label = { ...whole, left: Math.max(whole.left, holder.left), right: Math.min(whole.right, holder.right) };
      const badge = [...tab.querySelectorAll("span")].find((s) => s.textContent === "99+");
      return {
        name: text.textContent,
        tab: plain(tab.getBoundingClientRect())!,
        label,
        shortened: whole.right - whole.left > label.right - label.left + 0.5,
        badge: plain(badge?.getBoundingClientRect()),
      };
    }),
  );
}

for (const width of [320, 390]) {
  test(`bottom bar labels keep apart at ${width}px, with room for the Inbox count (#887)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const db = createClient({ url: DATABASE_URL });
    const ids = Array.from({ length: 100 }, (_, i) => `small-layout-${i}`);
    try {
      await db.batch(ids.map((id) => ({
        sql: "INSERT INTO inbox_documents (id, filename, storedName, mimeType, size, extractionStatus) VALUES (?, 'a.pdf', ?, 'application/pdf', 1, 'COMPLETED')",
        args: [id, id],
      })));
      await page.goto("/dashboard");
      await expect(page.locator("nav.fixed").getByText("99+")).toBeVisible();

      const tabs = await bottomBar(page);
      expect(tabs.map((t) => t.name)).toEqual(["Dashboard", "Contracts", "Warranties", "Upcoming", "More"]);
      let previousEnd = 0;
      for (const { name, tab, label, shortened } of tabs) {
        // 2px from the screen edge, then 4px between one label and the next.
        expect(label.left - previousEnd, name!).toBeGreaterThanOrEqual(previousEnd === 0 ? 1.9 : 3.9);
        expect(shortened, name!).toBe(false);
        previousEnd = label.right;
        expect(tab.right - tab.left, name!).toBeGreaterThanOrEqual(44);
        expect(tab.bottom - tab.top, name!).toBeGreaterThanOrEqual(44);
      }
      const more = tabs[4];
      expect(more.tab.right).toBeLessThanOrEqual(width + 0.5);
      expect(more.badge!.left).toBeGreaterThanOrEqual(more.tab.left);
      expect(more.badge!.right).toBeLessThanOrEqual(more.tab.right);
      expect(more.badge!.bottom).toBeLessThanOrEqual(more.label.top);
      // Where there is room, the five tabs stay the same width.
      if (width === 390) for (const { tab } of tabs) expect(tab.right - tab.left).toBeCloseTo(78, 0);
    } finally {
      await db.execute("DELETE FROM inbox_documents WHERE id LIKE 'small-layout-%'");
      db.close();
    }
  });
}

// Android's font size setting enlarges the app's text, whatever its CSS size.
// No browser setting does that here, so the test multiplies the labels' 12px.
for (const [width, scale] of [[320, 1.3], [320, 2], [390, 1.3], [390, 2]] as const) {
  test(`every bottom bar tab stays on screen with text ${scale}x bigger at ${width}px (#887)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/dashboard");
    await page.addStyleTag({ content: `nav.fixed > * { font-size: ${12 * scale}px !important; }` });

    const tabs = await bottomBar(page);
    let previousEnd = 0;
    for (const { name, tab, label } of tabs) {
      expect(tab.left, name!).toBeGreaterThanOrEqual(-0.5);
      expect(tab.right, name!).toBeLessThanOrEqual(width + 0.5);
      expect(tab.right - tab.left, name!).toBeGreaterThanOrEqual(43.9);
      expect(label.left - previousEnd, name!).toBeGreaterThanOrEqual(previousEnd === 0 ? 1.9 : 3.9);
      previousEnd = label.right;
    }
    expect(previousEnd).toBeLessThanOrEqual(width);

    // A label that is cut short is still the tab's whole name.
    for (const name of ["Dashboard", "Contracts", "Warranties", "Upcoming"]) {
      await expect(page.locator("nav.fixed").getByRole("link", { name, exact: true })).toBeVisible();
    }
    // A real click, near More's outer edge, for the menu nothing else reaches.
    await expect(async () => {
      await page.mouse.click(tabs[4].tab.right - 4, tabs[4].tab.top + 24);
      await expect(page.getByRole("dialog", { name: "More navigation options" })).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10_000 });
  });
}
