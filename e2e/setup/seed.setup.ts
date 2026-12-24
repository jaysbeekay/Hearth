import fs from "fs";
import { test as setup, expect } from "@playwright/test";
import {
  AUTH_DIR,
  ADMIN_AUTH_FILE,
  MEMBER_AUTH_FILE,
  FIXTURES_FILE,
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  MEMBER_EMAIL,
  MEMBER_PASSWORD,
  type Fixtures,
} from "../env";
import { skipForcedPasswordChange } from "../db";

// Runs before the seed below, while setup is still open (#808).
setup("setup suggests the region's currency, or asks for one", async ({ browser }) => {
  for (const [locale, suggested] of [["en-ZA", "ZAR"], ["pl-PL", ""]]) {
    const context = await browser.newContext({ locale });
    const page = await context.newPage();
    await page.goto("/setup");
    const currency = page.getByLabel("Currency");
    await expect(currency, locale).toHaveValue(suggested);

    await page.locator('input[name="name"]').fill("Someone");
    await page.locator('input[name="email"]').fill("someone@example.com");
    await page.locator('input[name="password"]').fill("a-long-enough-password");
    if (!suggested) {
      // The browser stops the form while no currency is chosen.
      await expect(currency.locator("option:checked")).toHaveText("Choose a currency");
      await page.locator('button[type="submit"]').click();
      expect(await currency.evaluate((el) => (el as HTMLSelectElement).validity.valueMissing)).toBe(true);
    }
    // A choice survives an attempt the server refuses.
    await currency.selectOption("NZD");
    await page.locator('input[name="name"]').fill("   ");
    await page.locator('button[type="submit"]').click();
    await expect(page.getByText("Name is required")).toBeVisible();
    await expect(currency).toHaveValue("NZD");
    await context.close();
  }
});

setup("seed admin + member users and a sample trip", async ({ page, browser }) => {
  fs.mkdirSync(AUTH_DIR, { recursive: true });

  // Fresh DB has no users yet, so this lands on /setup. Enable every optional
  // module so the route smoke tests exercise the real pages instead of their
  // module-gating redirects.
  await page.goto("/setup");
  await expect(page).toHaveURL(/\/setup/);
  await page.locator('input[name="name"]').fill("E2E Admin");
  await page.locator('input[name="email"]').fill(ADMIN_EMAIL);
  const password = page.locator('input[name="password"]');
  await password.fill(ADMIN_PASSWORD);
  // #795 — the password can be shown to check it, and hidden again.
  await expect(password).toHaveAttribute("type", "password");
  await page.getByLabel("Show password").check();
  await expect(password).toHaveAttribute("type", "text");
  await expect(password).toHaveValue(ADMIN_PASSWORD);
  await page.getByLabel("Show password").uncheck();
  await expect(password).toHaveAttribute("type", "password");
  // The browser's region would suggest USD; the specs' records are in AUD.
  await page.locator('select[name="currency"]').selectOption("AUD");
  for (const moduleKey of ["HOME", "VEHICLES", "INVENTORY", "WEALTH", "TRAVEL"]) {
    await page.locator(`input[type="checkbox"][value="${moduleKey}"]`).check();
  }
  // Opt in to the AI assistant too (specs 01/07/09 use /assistant); setup then
  // finishes on the AI settings page to choose a provider.
  await page.locator('input[type="checkbox"][name="assistant"]').check();
  await page.locator('button[type="submit"]').click();
  await page.waitForURL(/\/settings\/ai\?welcome=assistant/);
  await page.context().storageState({ path: ADMIN_AUTH_FILE });

  // A second, non-admin household member — used to verify Travel's
  // "shared household-wide, no role gate" design and the admin-only
  // restriction on the Modules settings page.
  await page.goto("/settings/users");
  await page.locator("#name").fill("E2E Member");
  await page.locator("#email").fill(MEMBER_EMAIL);
  await page.locator("#password").fill(MEMBER_PASSWORD);
  await page.locator("main button[type=submit]").click();
  await expect(page.locator("body")).toContainText(MEMBER_EMAIL);
  await skipForcedPasswordChange(MEMBER_EMAIL);

  // Seed a trip with one segment so later specs have a stable target
  // instead of each having to create their own trip.
  await page.goto("/travel/new");
  await page.locator("#title").fill("E2E Trip A");
  await page.locator("#destination").fill("Tokyo");
  await page.locator("#startDate").fill("2026-09-01");
  await page.locator("#endDate").fill("2026-09-10");
  await page.locator("main button[type=submit]").click();
  // Exclude "new" itself: the create form's own URL (/travel/new) already
  // satisfies a bare /\/travel\/[^/]+$/ pattern, so without this the wait
  // resolves instantly instead of waiting for the post-submit redirect.
  await page.waitForURL(/\/travel\/(?!new$)[^/]+$/);
  const tripAId = new URL(page.url()).pathname.split("/").pop()!;

  await page.goto(`/travel/${tripAId}/segments/new`);
  await page.locator('select[name="type"]').selectOption("FLIGHT");
  await page.locator('input[name="title"]').fill("E2E Flight Segment");
  await page.locator('input[name="startDate"]').fill("2026-09-01");
  await page.locator('input[name="endDate"]').fill("2026-09-01");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(`**/travel/${tripAId}`);
  await expect(page.locator("body")).toContainText("E2E Flight Segment");

  // Capture the member's own session in a separate context, leaving the
  // admin's page/context untouched.
  const memberContext = await browser.newContext();
  const memberPage = await memberContext.newPage();
  await memberPage.goto("/login");
  await memberPage.locator('input[name="email"]').fill(MEMBER_EMAIL);
  await memberPage.locator('input[name="password"]').fill(MEMBER_PASSWORD);
  await memberPage.locator("form button[type=submit]").click();
  await memberPage.waitForURL(/\/dashboard/);
  await memberContext.storageState({ path: MEMBER_AUTH_FILE });
  await memberContext.close();

  const fixtures: Fixtures = { tripAId };
  fs.writeFileSync(FIXTURES_FILE, JSON.stringify(fixtures, null, 2));
});
