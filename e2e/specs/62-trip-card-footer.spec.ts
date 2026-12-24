import { test, expect, type Locator, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

// Three cards per row from 1024px, so 1100px gives each card about as much
// room as the 1280px screenshot did with the Assistant rail open.
test.use({ storageState: ADMIN_AUTH_FILE, viewport: { width: 1100, height: 900 } });

type Box = { top: number; bottom: number; left: number; right: number };

// The line boxes a substring of the element's text is drawn in.
function rectsOf(el: Locator, text: string): Promise<Box[]> {
  return el.evaluate((root, needle) => {
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) nodes.push(walker.currentNode as Text);
    const full = nodes.map((n) => n.data).join("");
    const start = full.indexOf(needle);
    if (start < 0) throw new Error(`"${needle}" not in "${full}"`);
    const locate = (offset: number): [Text, number] => {
      for (const n of nodes) {
        if (offset <= n.data.length) return [n, offset];
        offset -= n.data.length;
      }
      throw new Error("offset past end");
    };
    const range = document.createRange();
    range.setStart(...locate(start));
    range.setEnd(...locate(start + needle.length));
    return [...range.getClientRects()]
      .filter((r) => r.width > 0)
      .map((r) => ({ top: r.top, bottom: r.bottom, left: r.left, right: r.right }));
  }, text);
}

async function expectOneLine(el: Locator, text: string) {
  const lines = new Set((await rectsOf(el, text)).map((r) => Math.round(r.top)));
  expect(lines.size, `"${text}" is drawn on one line`).toBe(1);
}

// Wherever a piece of `a` shares a line with a piece of `b`, they're at
// least 8px apart. Compared line by line, so a value that wraps is judged by
// the line it ends on, not by its whole bounding box.
async function expectApart(a: Locator, aText: string, b: Locator, bText: string) {
  const as = await rectsOf(a, aText);
  const bs = await rectsOf(b, bText);
  for (const ra of as) {
    for (const rb of bs) {
      const sameLine = ra.top < rb.bottom - 1 && rb.top < ra.bottom - 1;
      if (sameLine) {
        const gap = Math.max(rb.left - ra.right, ra.left - rb.right);
        expect(gap, `"${aText}" and "${bText}" share a line`).toBeGreaterThanOrEqual(8);
      }
    }
  }
}

async function addTrip(page: Page, title: string) {
  await page.goto("/travel/new");
  await page.locator("#title").fill(title);
  await page.locator("#startDate").fill("2027-01-31");
  await page.locator("#endDate").fill("2027-02-14");
  await Promise.all([
    page.waitForURL(/\/travel\/(?!new$)[^/]+$/),
    page.getByRole("button", { name: "Add trip" }).click(),
  ]);
}

async function addWarranty(page: Page, description: string) {
  await page.goto("/products/new");
  await page.locator("#description").fill(description);
  await page.locator("#warrantyEndDate").fill("2029-12-24");
  await page.locator("#price").fill("12345678.90");
  await Promise.all([
    page.waitForURL(/\/products\/(?!new$)[^/]+$/),
    page.locator("main button[type=submit]").click(),
  ]);
}

async function expectNoOverflow(card: Locator) {
  const { scroll, client } = await card.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(scroll).toBeLessThanOrEqual(client);
}

// #774 — a trip card's date range ran into its segment count
// ("14 Feb 2027 5 segments"), or both wrapped mid-value ("24 Dec / 2026",
// "3 / segments").
test("a trip card keeps its date range and segment count apart and whole (#774)", async ({ page }) => {
  const title = `Footer Trip ${Date.now()}`;
  await addTrip(page, title);

  await page.goto("/travel");
  const card = page.getByRole("link", { name: new RegExp(title) });
  const count = card.getByText(/^\d+ segments?$/);
  const range = card.getByText(/2027.*–.*2027/);
  await expect(count).toBeVisible();
  await expect(range).toBeVisible();
  const countText = (await count.textContent())!;

  await expectOneLine(count, countText);
  await expectOneLine(range, "31 Jan 2027");
  await expectOneLine(range, "14 Feb 2027");
  await expectApart(range, "14 Feb 2027", count, countText);

  // On a phone the footer wraps instead of pushing past the card's edge.
  await page.setViewportSize({ width: 360, height: 800 });
  await expectNoOverflow(card);
});

// #774 — the same footer on a warranty card ran its end date into a long price.
test("a warranty card keeps its end date and price apart and whole (#774)", async ({ page }) => {
  // On main the end date wrapped in a narrow multi-column card. Since #952
  // the list is a table from lg up, so check the narrowest two-column card
  // left: just past 2 × 18rem below md, each card at about the 18rem minimum.
  await page.setViewportSize({ width: 624, height: 900 });
  const description = `Footer Warranty ${Date.now()}`;
  await addWarranty(page, description);

  await page.goto("/products");
  const card = page.getByRole("link", { name: new RegExp(description) });
  const ends = card.getByText(/^Warranty ends /);
  const price = card.getByText(/12,345,678\.90/);
  await expect(ends).toBeVisible();
  await expect(price).toBeVisible();
  const endText = (await ends.textContent())!.replace("Warranty ends ", "");
  const priceText = (await price.textContent())!;

  await expectOneLine(ends, endText);
  await expectOneLine(price, priceText);
  await expectApart(ends, endText, price, priceText);

  await page.setViewportSize({ width: 360, height: 800 });
  await expectNoOverflow(card);
});
