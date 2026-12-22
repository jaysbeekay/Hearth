import { test, expect, type Locator } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

// Three cards per row from 1024px, so 1100px gives each card about as much
// room as the 1280px screenshot did with the Assistant rail open.
test.use({ storageState: ADMIN_AUTH_FILE, viewport: { width: 1100, height: 900 } });

// How many lines a substring of the element's text is drawn on.
function linesOf(el: Locator, text: string): Promise<number> {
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
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  }, text);
}

// #774 — a trip card's date range ran into its segment count
// ("14 Feb 2027 5 segments"), or both wrapped mid-value ("24 Dec / 2026",
// "3 / segments").
test("a trip card keeps its date range and segment count apart and whole (#774)", async ({ page }) => {
  const title = `Footer Trip ${Date.now()}`;
  await page.goto("/travel/new");
  await page.locator("#title").fill(title);
  await page.locator("#startDate").fill("2027-01-31");
  await page.locator("#endDate").fill("2027-02-14");
  await Promise.all([
    page.waitForURL(/\/travel\/(?!new$)[^/]+$/),
    page.getByRole("button", { name: "Add trip" }).click(),
  ]);

  await page.goto("/travel");
  const card = page.getByRole("link", { name: new RegExp(title) });
  const count = card.getByText(/^\d+ segments?$/);
  const range = card.getByText(/2027.*–.*2027/);
  await expect(count).toBeVisible();
  await expect(range).toBeVisible();

  // Neither the count nor either date is split across lines.
  expect(await linesOf(count, (await count.textContent())!)).toBe(1);
  expect(await linesOf(range, "31 Jan 2027")).toBe(1);
  expect(await linesOf(range, "14 Feb 2027")).toBe(1);

  // Side by side with a visible gap, or stacked below the range.
  const c = (await count.boundingBox())!;
  const r = (await range.boundingBox())!;
  if (c.y < r.y + r.height - 1) expect(c.x - (r.x + r.width)).toBeGreaterThanOrEqual(8);
  else expect(c.y).toBeGreaterThanOrEqual(r.y + r.height - 1);
});
