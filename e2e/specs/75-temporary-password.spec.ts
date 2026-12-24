import { test, expect, type Browser, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE, BASE_URL, MEMBER_AUTH_FILE } from "../env";
import { openTestDb } from "../db";

// #939 — a "Temporary password" an admin chooses for a new member has to be
// replaced at first sign-in. Until then the member reaches the
// change-password step and nothing else: not a page, not the API, not sync.

const TEMPORARY = "E2eTemporaryPassw0rd!939";
const OWN = "E2eOwnPassw0rd!939";
const MEMBER = "temporary-member@e2e.local";
const READONLY = "temporary-readonly@e2e.local";

test.describe.configure({ mode: "serial" });

async function signIn(page: Page, email: string, password: string, lands: RegExp) {
  await page.goto("/login");
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator("form button[type=submit]").click();
  await page.waitForURL(lands);
}

async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  return context.newPage();
}

async function mustChangePassword(email: string) {
  const db = openTestDb();
  try {
    const result = await db.execute({ sql: "SELECT mustChangePassword FROM users WHERE email = ?", args: [email] });
    return Number(result.rows[0].mustChangePassword);
  } finally {
    db.close();
  }
}

const syncNothing = (page: Page) =>
  page.request.post("/api/sync", { headers: { origin: BASE_URL }, multipart: { operations: "[]" } });

async function expectOnlyTheChangeStep(page: Page) {
  for (const path of ["/dashboard", "/contracts", "/settings", "/settings/users", "/"]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/change-password$/);
  }
  await expect(page.getByRole("heading", { name: "Choose your password" })).toBeVisible();
  expect((await page.request.get("/api/search?q=e2e")).status()).toBe(403);
  expect((await page.request.get("/api/export/contracts", { maxRedirects: 0 })).status()).toBe(403);
  expect((await syncNothing(page)).status()).toBe(403);
}

test("an admin adds members with temporary passwords", async ({ browser }) => {
  const context = await browser.newContext({ storageState: ADMIN_AUTH_FILE });
  const page = await context.newPage();
  for (const [name, email, role] of [
    ["Temporary Member", MEMBER, "MEMBER"],
    ["Temporary Viewer", READONLY, "READONLY"],
  ]) {
    await page.goto("/settings/users");
    await page.locator("#name").fill(name);
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(TEMPORARY);
    await page.locator("#role").selectOption(role);
    await page.locator("form:has(#password) button[type=submit]").click();
    await expect(page.locator("main")).toContainText(
      `${name} was added. To sign in they need this site's address, their email address and the temporary password. They'll choose their own password when they first sign in.`,
    );
    expect(await mustChangePassword(email)).toBe(1);
  }
  await context.close();
});

test("the change-password step needs a session", async ({ browser }) => {
  const page = await freshPage(browser);
  await page.goto("/change-password");
  await expect(page).toHaveURL(/\/login/);
  await page.context().close();
});

test("a member on a temporary password must change it before anything else", async ({ browser }) => {
  const page = await freshPage(browser);
  await signIn(page, MEMBER, TEMPORARY, /\/change-password$/);
  await expectOnlyTheChangeStep(page);

  const temporary = page.getByLabel("Temporary password");
  const next = page.getByLabel("New password");
  const submit = page.getByRole("button", { name: "Update password" });

  await temporary.fill("not-the-temporary-one");
  await next.fill(OWN);
  await submit.click();
  await expect(page.locator("main")).toContainText("Current password is incorrect.");

  await temporary.fill(TEMPORARY);
  await next.fill(TEMPORARY);
  await submit.click();
  await expect(page.locator("main")).toContainText("Choose a password that's different from the temporary one.");
  expect(await mustChangePassword(MEMBER)).toBe(1);
  await expectOnlyTheChangeStep(page);

  await temporary.fill(TEMPORARY);
  await next.fill(OWN);
  await submit.click();
  await page.waitForURL(/\/login\?passwordChanged=1/);
  await expect(page.locator("main")).toContainText("Password updated.");
  expect(await mustChangePassword(MEMBER)).toBe(0);

  // Their own password opens the app, and the step is gone.
  await signIn(page, MEMBER, OWN, /\/dashboard/);
  await page.goto("/change-password");
  await expect(page).toHaveURL(/\/dashboard/);
  expect((await page.request.get("/api/search?q=e2e")).status()).toBe(200);
  expect((await syncNothing(page)).status()).toBe(200);
  await page.context().close();
});

test("a read-only member is held the same way, and can still sign out", async ({ browser }) => {
  const page = await freshPage(browser);
  await signIn(page, READONLY, TEMPORARY, /\/change-password$/);
  await expectOnlyTheChangeStep(page);

  // Enabled once the page is hydrated; Sign out is a client-side button.
  await expect(page.getByRole("button", { name: "Update password" })).toBeEnabled();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(/\/login/);
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);

  // Signing out didn't get them past it.
  await signIn(page, READONLY, TEMPORARY, /\/change-password$/);
  await page.getByLabel("Temporary password").fill(TEMPORARY);
  await page.getByLabel("New password").fill(OWN);
  await page.getByRole("button", { name: "Update password" }).click();
  await page.waitForURL(/\/login\?passwordChanged=1/);
  await signIn(page, READONLY, OWN, /\/dashboard/);
  await page.context().close();
});

test("a member who was never given a temporary password is unaffected", async ({ browser }) => {
  const context = await browser.newContext({ storageState: MEMBER_AUTH_FILE });
  const page = await context.newPage();
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard/);
  expect((await page.request.get("/api/search?q=e2e")).status()).toBe(200);
  await page.goto("/change-password");
  await expect(page).toHaveURL(/\/dashboard/);
  await context.close();
});
