import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";
import { seedEveryPage } from "../everyPage";
import { tapAreaProblems } from "../tapAreas";

// #838: on a phone, everything someone can tap has a tap area of at least
// 44x44px that doesn't reach over its neighbours.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

// The Dashboard's summary line reads as a sentence, so its links are exempt (WCAG 2.5.8).
const SUMMARY_LINE = /^a "(\d+ active contracts?|\d+ warrant(y|ies)|about .+ a month)" (is|reaches) /;

test.describe("signed in", () => {
  test.use({ storageState: ADMIN_AUTH_FILE });

  test("every control on every page is easy to tap", async ({ page }) => {
    test.setTimeout(900_000);
    for (const path of await seedEveryPage()) {
      await page.goto(path);
      await expect(page.locator("main h1").first(), path).not.toHaveText("Something went wrong");
      // The folded parts of a page hold controls too.
      await page.evaluate(() => {
        for (const details of document.querySelectorAll("details")) details.open = true;
      });
      const problems = await tapAreaProblems(page);
      expect.soft(path === "/dashboard" ? problems.filter((p) => !SUMMARY_LINE.test(p)) : problems, path).toEqual([]);
    }
  });

  test("every control in the menus and sheets is easy to tap", async ({ page }) => {
    const openings = [
      ["/dashboard", "More navigation options"],
      ["/contracts", "Filters"],
      ["/contracts", "More list actions"],
    ] as const;
    for (const [path, name] of openings) {
      await page.goto(path);
      await page.getByRole("button", { name, exact: name === "Filters" }).first().click();
      await expect(page.getByRole("dialog", { name })).toBeVisible();
      expect.soft((await tapAreaProblems(page)).filter((p) => !SUMMARY_LINE.test(p)), name).toEqual([]);
    }
  });
});

test.describe("with a mouse", () => {
  test.use({ viewport: { width: 1280, height: 900 }, hasTouch: false, isMobile: false, storageState: ADMIN_AUTH_FILE });

  test("fields, checkbox rows and tabs stay compact", async ({ page }) => {
    await page.goto("/contracts/new");
    await page.evaluate(() => {
      for (const details of document.querySelectorAll("details")) details.open = true;
    });
    const height = async (selector: string) => (await page.locator(selector).first().boundingBox())?.height;
    expect(await height("#title")).toBe(36);
    expect(await height("#category")).toBe(36);
    expect(await height("label[for=isTaxDeductible]")).toBeLessThanOrEqual(20);
    await page.goto("/documents");
    expect(await height("main a[href='/documents/inbox']")).toBeLessThanOrEqual(30);

    await seedEveryPage();
    await page.goto("/documents/inbox");
    expect(await height("main a[href^='/api/documents/']")).toBeLessThanOrEqual(20);
    expect(await height("main select")).toBe(36);
    await page.goto("/documents/imports");
    expect(await height("label:has(> input[aria-label^=Select])")).toBeLessThanOrEqual(16);

    await page.goto("/import");
    await page.locator("input[type=file]").first().setInputFiles(
      ["one.pdf", "two.pdf"].map((name) => ({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%%EOF") })),
    );
    await page.getByLabel("Select one.pdf").waitFor();
    expect(await height("label:has(> input[aria-label^=Select])")).toBeLessThanOrEqual(16);
    expect(await height("main select")).toBe(36);
  });
});

test("every control on the signed-out pages is easy to tap", async ({ page }) => {
  for (const path of ["/login", "/forgot-password", "/reset-password/unknown", "/accept-invitation/unknown"]) {
    await page.goto(path);
    await page.locator("h1").first().waitFor();
    expect.soft(await tapAreaProblems(page), path).toEqual([]);
  }
});
