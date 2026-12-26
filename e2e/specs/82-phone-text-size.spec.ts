import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";
import { seedEveryPage } from "../everyPage";
import { stubPhoneApp } from "../phoneApp";

// #815: in the iPhone app, Hearth's pages follow the phone's text-size
// setting. The app reads the size iOS gives body text from a hidden probe
// (`font: -apple-system-body`), which no browser here understands, so these
// tests give the probe the size iOS would: 23px is its largest standard size
// (17px is the default) and 34px is twice the default.

const PHONE = { width: 390, height: 844 };
// A touch screen, so the styles for a coarse pointer apply as they do on a phone.
test.use({ storageState: ADMIN_AUTH_FILE, viewport: PHONE, hasTouch: true });

const rootSize = (page: Page) => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));

async function setBodySize(page: Page, px: number) {
  await page.addStyleTag({ content: `.text-size-probe { font-size: ${px}px !important; }` });
  await expect.poll(() => rootSize(page)).toBeCloseTo(Math.min(2, px / 17) * 16, 1);
}

// What is pushed off the side of the screen, or cut off by its own box.
function layoutProblems(page: Page) {
  return page.evaluate(() => {
    const problems: string[] = [];
    const name = (el: Element) => `${el.tagName.toLowerCase()}.${String(el.getAttribute("class") ?? "").slice(0, 70)} "${(el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40)}"`;
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > width) problems.push(`the page scrolls sideways (${document.documentElement.scrollWidth}px)`);
    // A table that scrolls sideways, or a line cut short with an ellipsis, by design.
    const scrolls = (el: Element) => getComputedStyle(el).overflowX !== "visible";
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      const box = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if (!box.width || !box.height || style.visibility === "hidden" || style.position === "fixed") continue;
      if (el.closest(".sr-only, .sr-only-focusable, .text-size-probe, nextjs-portal, [aria-hidden=true]")) continue;
      let scroller = el.parentElement;
      while (scroller && !scrolls(scroller)) scroller = scroller.parentElement;
      if (!scroller && (box.left < -0.5 || box.right > width + 0.5)) problems.push(`off screen: ${name(el)}`);
      // Text cut off by a box with a fixed height. A field scrolls its own value.
      if (el.matches("input, select, textarea")) continue;
      const clamps = style.webkitLineClamp !== "none" || style.textOverflow === "ellipsis";
      if (!clamps && ["hidden", "clip"].includes(style.overflowY) && el.scrollHeight > el.clientHeight + 1) problems.push(`cut off: ${name(el)}`);
      // A line that is cut short on purpose still has room for a few words.
      if (style.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth && el.clientWidth < 80) problems.push(`squeezed to ${el.clientWidth}px: ${name(el)}`);
    }
    return problems;
  });
}

test("text follows the iPhone's text size on every page, and nothing is cut off", async ({ page }) => {
  test.setTimeout(900_000);
  await stubPhoneApp(page);
  for (const path of await seedEveryPage()) {
    await page.goto(path);
    await expect(page.locator("main h1").first(), path).not.toHaveText("Something went wrong");
    await setBodySize(page, 23);
    expect.soft(await layoutProblems(page), `${path} at the largest standard size`).toEqual([]);
    await setBodySize(page, 34);
    expect.soft(await layoutProblems(page), `${path} at twice the default`).toEqual([]);
  }
});

test("the text size is left alone in a browser, and at the iPhone's default", async ({ page }) => {
  await page.goto("/contracts");
  await expect(page.locator("main h1")).toBeVisible();
  // No phone app: nothing reads the size, and nothing is set.
  await expect(page.locator(".text-size-probe")).toHaveCount(0);
  expect(await page.locator("html").getAttribute("style")).toBeNull();
  expect(await rootSize(page)).toBe(16);
  const inBrowser = await page.locator("main").evaluate((main) => main.getBoundingClientRect().height);

  await stubPhoneApp(page);
  await page.goto("/contracts");
  await expect(page.locator(".text-size-probe")).toHaveCount(1);
  expect(await page.locator("html").getAttribute("style")).toBeNull();
  expect(await page.locator("main").evaluate((main) => main.getBoundingClientRect().height)).toBe(inBrowser);
  // The rows that wrap with bigger text don't at the usual size, even on a narrow phone.
  await page.setViewportSize({ width: 360, height: 844 });
  await page.goto("/documents");
  await expect(page.locator("html[data-text-scaled]")).toHaveCount(0);
  const tabTops = await page.locator('main a[href^="/documents"]').evaluateAll((tabs) =>
    tabs.filter((tab) => getComputedStyle(tab).borderBottomWidth === "2px").map((tab) => Math.round(tab.getBoundingClientRect().bottom)),
  );
  expect(tabTops.length).toBeGreaterThanOrEqual(3);
  expect(new Set(tabTops).size).toBe(1);
});

for (const px of [23, 34]) {
  test(`an empty date field's "Choose a date" stays inside the field with body text at ${px}px`, async ({ page }) => {
    await stubPhoneApp(page);
    await page.goto("/inventory/new");
    await setBodySize(page, px);
    const fields = await page.locator('main input[type="date"]').evaluateAll((inputs) =>
      inputs.map((input) => {
        const [field, hint] = [input.getBoundingClientRect(), input.parentElement!.querySelector("span[aria-hidden]")!.getBoundingClientRect()];
        return { inside: hint.top >= field.top - 0.5 && hint.bottom <= field.bottom + 0.5 && hint.left >= field.left && hint.right <= field.right + 0.5, tall: field.height >= 44 };
      }),
    );
    expect(fields.length).toBeGreaterThan(0);
    for (const field of fields) expect(field).toEqual({ inside: true, tall: true });
  });
}

test("text grows and shrinks with the setting while the app is open, and spacing stays", async ({ page }) => {
  await stubPhoneApp(page);
  await page.goto("/contracts/new");
  const label = page.locator("main label").first();
  const sizes = () =>
    label.evaluate((el) => ({
      text: parseFloat(getComputedStyle(el).fontSize),
      padding: getComputedStyle(document.querySelector("main")!).paddingLeft,
      field: parseFloat(getComputedStyle(document.querySelector("main input:not([type=hidden])")!).fontSize),
    }));
  const usual = await sizes();

  await setBodySize(page, 23);
  expect(await sizes()).toEqual({ text: expect.closeTo((usual.text * 23) / 17, 1), padding: usual.padding, field: expect.closeTo((16 * 23) / 17, 1) });
  // iOS's largest accessibility size: text stops at twice its usual size.
  await setBodySize(page, 53);
  expect((await sizes()).text).toBeCloseTo(usual.text * 2, 1);
  // The smallest setting: text shrinks, and a field stays at 16px so iOS doesn't zoom in on it.
  await setBodySize(page, 14);
  expect(await sizes()).toEqual({ text: expect.closeTo((usual.text * 14) / 17, 1), padding: usual.padding, field: 16 });
  // Back at the default, nothing is left behind.
  await setBodySize(page, 17);
  expect(await page.locator("html").getAttribute("style")).toBe("");
  expect(await sizes()).toEqual(usual);
});

for (const [width, px] of [[390, 23], [390, 34], [360, 34]] as const) {
  test(`the bottom bar's five names fit at ${width}px with body text at ${px}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await stubPhoneApp(page);
    await page.goto("/dashboard");
    await setBodySize(page, px);
    const labels = await page.locator("nav span.truncate").evaluateAll((spans) =>
      spans.filter((el) => el.getBoundingClientRect().width > 0 && getComputedStyle(el).position !== "absolute").map((el) => ({ text: el.textContent, size: getComputedStyle(el).fontSize, cut: el.scrollWidth > el.clientWidth, right: el.getBoundingClientRect().right })),
    );
    expect(labels.map((label) => label.text)).toEqual(expect.arrayContaining(["Dashboard", "Contracts", "Warranties", "More"]));
    for (const label of labels) {
      expect(label, label.text ?? "").toMatchObject({ size: "14px", cut: false });
      expect(label.right, label.text ?? "").toBeLessThanOrEqual(width);
    }
  });
}
