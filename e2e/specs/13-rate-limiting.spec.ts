import { test, expect, type APIRequestContext } from "@playwright/test";

// #155: there was no throttling anywhere, so password and TOTP guessing were
// bounded only by how fast requests could be sent.
//
// Uses addresses that belong to no account, so exhausting their buckets
// can't affect the seeded admin/member logins other specs depend on. No other
// spec may use them either: a member added under one can't sign in for the
// next 15 minutes (#1020). tests/unit/e2e-throttled-addresses.test.ts checks.
//
// The e2e server runs without TRUST_PROXY, like the plain compose file, so it
// can't tell clients apart: sign-in is limited per account only, at 50 wrong
// passwords per 15 minutes (#708), not 10 per account and address.
const THROTTLE_EMAIL = "throttle-probe@e2e.local";
const WRONG_PASSWORD = "definitely-not-the-password";
const ACCOUNT_LIMIT = 50;

/** Posts wrong passwords to NextAuth's callback route until it refuses the account. */
async function exhaustAccount(api: APIRequestContext, email: string) {
  const callback = async () => {
    const { csrfToken } = await (await api.get("/api/auth/csrf")).json();
    const res = await api.post("/api/auth/callback/credentials", {
      form: { email, password: WRONG_PASSWORD, csrfToken, callbackUrl: "/" },
      maxRedirects: 0,
    });
    return res.headers()["location"] ?? "";
  };

  // Every direct guess counts toward the account limit, then the route refuses.
  for (let attempt = 1; attempt <= ACCOUNT_LIMIT; attempt++) {
    expect(await callback()).not.toContain("code=throttled");
  }
  expect(await callback()).toContain("code=throttled");
}

test("without a trusted proxy, a few wrong passwords from anyone don't lock the account", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();

  // Past the old per-address limit of 10, which on a proxy-less install let
  // anyone lock any account for everyone.
  for (let attempt = 1; attempt <= 12; attempt++) {
    await page.goto("/login");
    await page.locator('input[name="email"]').fill(THROTTLE_EMAIL);
    await page.locator('input[name="password"]').fill(WRONG_PASSWORD);
    await page.locator("form button[type=submit]").click();
    await expect(page.locator("body")).toContainText("Invalid email or password");
  }

  await context.close();
});

test("throttling is per-account, so one attacker can't lock everyone out", async ({ playwright, browser }) => {
  // One account is locked first; a different account must still be able to
  // attempt a sign-in, otherwise guessing at one account would deny service
  // to the household (#744).
  const api = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
  await exhaustAccount(api, "locked-out@e2e.local");
  await api.dispose();

  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto("/login");
  await page.locator('input[name="email"]').fill("someone-else@e2e.local");
  await page.locator('input[name="password"]').fill(WRONG_PASSWORD);
  await page.locator("form button[type=submit]").click();

  await expect(page.locator("body")).toContainText("Invalid email or password");
  await expect(page.locator("body")).not.toContainText("Too many attempts");

  await context.close();
});

// #702 — NextAuth's own credentials callback route used to skip the throttle
// entirely. Guesses posted straight to it must count toward the same limit as
// the login form, in the real server build.
test("the credentials callback route shares the login form's throttle, and the message says so", async ({
  playwright,
  browser,
}) => {
  const email = "callback-probe@e2e.local";
  const api = await playwright.request.newContext({ baseURL: test.info().project.use.baseURL });
  await exhaustAccount(api, email);

  // The form sees the same counter and says when to try again.
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto("/login");
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(WRONG_PASSWORD);
  await page.locator("form button[type=submit]").click();
  await expect(page.locator("body")).toContainText(/Too many attempts/);
  await expect(page.locator("body")).toContainText(/Try again in \d+ minute/);

  await context.close();
  await api.dispose();
});
