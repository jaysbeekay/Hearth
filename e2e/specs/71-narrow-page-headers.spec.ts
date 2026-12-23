import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

// #889: at 320px the "Subscribe in your calendar" button covered the end of
// the Upcoming heading.
test.use({ storageState: ADMIN_AUTH_FILE });

/** The heading's text and every control on the page that covers part of it, or runs off the side. */
const headerProblems = (page: Page) =>
  page.evaluate(() => {
    const heading = document.querySelector("main h1")!;
    const range = document.createRange();
    range.selectNodeContents(heading);
    const text = range.getBoundingClientRect();
    const problems = [...document.querySelectorAll("main a, main button, main summary")]
      .filter((el) => el.checkVisibility())
      .filter((el) => {
        const box = el.getBoundingClientRect();
        return box.left < text.right - 1 && box.right > text.left + 1 && box.top < text.bottom - 1 && box.bottom > text.top + 1;
      })
      .map((el) => `"${el.textContent?.trim() || el.getAttribute("aria-label")}" covers "${heading.textContent}"`);
    if (document.documentElement.scrollWidth > window.innerWidth) problems.push("the page scrolls sideways");
    return problems;
  });

const PAGES = [
  "/calendar", "/dashboard", "/review", "/contracts", "/products", "/inventory", "/home", "/vehicles", "/travel", "/wealth",
  "/wealth/portfolios", "/documents", "/documents/inbox", "/documents/imports", "/spend", "/import", "/reminders", "/help", "/settings",
];

test("nothing covers a page's heading on a narrow phone (#889)", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of PAGES) {
    await page.goto(path);
    await page.locator("main h1").first().waitFor();
    expect.soft(await headerProblems(page), path).toEqual([]);
  }
});

test("Upcoming's calendar button is under the text on a phone and beside the heading on a desktop (#889)", async ({ page }) => {
  await page.goto("/calendar");
  const button = page.getByRole("button", { name: "Subscribe in your calendar" });
  const heading = page.getByRole("heading", { name: "Upcoming", level: 1 });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const text = (await page.getByText("What's coming up across").boundingBox())!;
    expect((await button.boundingBox())!.y, `${width}px`).toBeGreaterThanOrEqual(text.y + text.height);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  const [box, title] = [(await button.boundingBox())!, (await heading.boundingBox())!];
  expect(box.y).toBeLessThan(title.y + title.height);
});
