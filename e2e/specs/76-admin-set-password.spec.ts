import { test, expect, type Browser, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE, ADMIN_EMAIL, ADMIN_PASSWORD, MEMBER_AUTH_FILE } from "../env";
import { openTestDb, passwordAlreadyChosen } from "../db";

// #939 — a member who forgot their password: an admin sets a temporary one
// on the Members page. The member is signed out everywhere, signs in with
// it, has to choose their own, and then reaches the dashboard.

const NAME = "Locked Out Member";
// Its own address: 13-rate-limiting.spec.ts uses up the sign-in limit of the
// ones it names, for 15 minutes, which refused this member's sign-in whenever
// the suite got here sooner than that (#1020).
const EMAIL = "forgot-password-939@e2e.local";
const FORGOTTEN = "E2eForgottenPassw0rd!939";
const TEMPORARY = "E2eResetPassw0rd!939";
const OWN = "E2eChosenPassw0rd!939";

test.describe.configure({ mode: "serial" });

let oldSession: Page;

async function freshPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  return context.newPage();
}

async function signIn(page: Page, password: string) {
  await page.goto("/login");
  await page.locator('input[name="email"]').fill(EMAIL);
  await page.locator('input[name="password"]').fill(password);
  await page.locator("form button[type=submit]").click();
}

async function userRow(email: string) {
  const db = openTestDb();
  try {
    const result = await db.execute({
      sql: "SELECT mustChangePassword, sessionVersion FROM users WHERE email = ?",
      args: [email],
    });
    return { mustChangePassword: Number(result.rows[0].mustChangePassword), sessionVersion: Number(result.rows[0].sessionVersion) };
  } finally {
    db.close();
  }
}

test("a member with their own password is signed in on a device", async ({ browser }) => {
  // A retry starts the file again, with the member an earlier attempt added.
  const db = openTestDb();
  try {
    await db.execute({ sql: "DELETE FROM users WHERE email = ?", args: [EMAIL] });
  } finally {
    db.close();
  }

  const admin = await (await browser.newContext({ storageState: ADMIN_AUTH_FILE })).newPage();
  await admin.goto("/settings/users");
  await admin.locator("#name").fill(NAME);
  await admin.locator("#email").fill(EMAIL);
  await admin.locator("#password").fill(FORGOTTEN);
  await admin.locator("form:has(#password) button[type=submit]").click();
  await expect(admin.locator("main")).toContainText(`${NAME} was added.`);
  await passwordAlreadyChosen(EMAIL);
  await admin.context().close();

  oldSession = await freshPage(browser);
  await signIn(oldSession, FORGOTTEN);
  await oldSession.waitForURL(/\/dashboard/);
});

test("only an admin sees Set new password, and not for an admin", async ({ browser }) => {
  const member = await (await browser.newContext({ storageState: MEMBER_AUTH_FILE })).newPage();
  await member.goto("/settings/users");
  await expect(member).not.toHaveURL(/\/settings\/users/);
  await member.context().close();

  const admin = await (await browser.newContext({ storageState: ADMIN_AUTH_FILE })).newPage();
  await admin.goto("/settings/users");
  await expect(admin.getByRole("button", { name: `Set new password for ${NAME}` })).toBeVisible();
  const adminRow = admin.locator("li", { hasText: ADMIN_EMAIL });
  await expect(adminRow.getByRole("button", { name: /Set new password/ })).toHaveCount(0);
  await admin.context().close();
});

test("the admin sets a temporary password, which signs the member out everywhere", async ({ browser }) => {
  const before = await userRow(EMAIL);
  const admin = await (await browser.newContext({ storageState: ADMIN_AUTH_FILE })).newPage();
  await admin.goto("/settings/users");
  await admin.getByRole("button", { name: `Set new password for ${NAME}` }).click();
  const dialog = admin.getByRole("dialog");
  await expect(dialog).toContainText(`${NAME} is signed out everywhere`);

  // Cancel changes nothing.
  await dialog.getByLabel("Temporary password").fill(TEMPORARY);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await userRow(EMAIL)).toEqual(before);

  // The admin's own password is needed; a wrong one changes nothing.
  await admin.getByRole("button", { name: `Set new password for ${NAME}` }).click();
  await dialog.getByLabel("Temporary password").fill(TEMPORARY);
  await dialog.getByLabel("Your own password").fill("not-the-admins-password");
  await dialog.getByRole("button", { name: "Set password" }).click();
  await expect(dialog).toContainText("Incorrect password.");
  expect(await userRow(EMAIL)).toEqual(before);

  await dialog.getByLabel("Temporary password").fill(TEMPORARY);
  await dialog.getByLabel("Your own password").fill(ADMIN_PASSWORD);
  await dialog.getByRole("button", { name: "Set password" }).click();
  await expect(admin.getByText(`${NAME} has a new temporary password.`)).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(await userRow(EMAIL)).toEqual({ mustChangePassword: 1, sessionVersion: before.sessionVersion + 1 });

  await admin.goto("/settings/security");
  await expect(admin.locator("main")).toContainText("temporary password set by an admin");
  await expect(admin.locator("main")).not.toContainText(TEMPORARY);
  await admin.context().close();

  // The device that was signed in is signed out, and the old password is gone.
  await oldSession.goto("/dashboard");
  await expect(oldSession).toHaveURL(/\/login/);
  await signIn(oldSession, FORGOTTEN);
  await expect(oldSession.locator("main")).toContainText("Invalid email or password.");
  await oldSession.context().close();
});

test("the member signs in with it, must choose their own, then reaches the dashboard", async ({ browser }) => {
  // Signed in without the sign-in form's action, as a passkey or GitHub
  // sign-in is: straight through NextAuth's own endpoint. Only the proxy
  // stands between this session and the dashboard.
  const page = await freshPage(browser);
  const { csrfToken } = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/callback/credentials", {
    form: { csrfToken, email: EMAIL, password: TEMPORARY, callbackUrl: "/dashboard" },
  });
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/change-password$/);
  expect((await page.request.get("/api/search?q=e2e")).status()).toBe(403);

  await page.getByLabel("Temporary password").fill(TEMPORARY);
  await page.getByLabel("New password").fill(OWN);
  await page.getByRole("button", { name: "Update password" }).click();
  await page.waitForURL(/\/login\?passwordChanged=1/);
  expect((await userRow(EMAIL)).mustChangePassword).toBe(0);

  await signIn(page, OWN);
  await page.waitForURL(/\/dashboard/);
  await page.context().close();
});
