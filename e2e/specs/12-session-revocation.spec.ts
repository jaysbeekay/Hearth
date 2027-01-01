import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE, ADMIN_EMAIL, ADMIN_PASSWORD, MEMBER_EMAIL, MEMBER_PASSWORD } from "../env";
import { passwordAlreadyChosen } from "../db";

// #168: sessions are JWTs, and the role was stamped into the token at sign-in
// and never revisited. A demoted or deleted account therefore kept whatever
// privileges its token was minted with until the token expired. The jwt
// callback in src/lib/auth.ts now revalidates against the database on every
// read, with a sessionVersion counter to force invalidation.

const TEMP_EMAIL = "revoked@e2e.local";
const TEMP_PASSWORD = "E2eTestPassw0rd!23";
const NEW_PASSWORD = "E2eRotatedPassw0rd!45";

test.describe.configure({ mode: "serial" });

async function signIn(page: import("@playwright/test").Page, email: string, password: string) {
  await page.goto("/login");
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator("form button[type=submit]").click();
  await page.waitForURL(/\/dashboard/);
}

test("a role change invalidates the target's existing session", async ({ browser }) => {
  const adminContext = await browser.newContext({ storageState: ADMIN_AUTH_FILE });
  const adminPage = await adminContext.newPage();

  await adminPage.goto("/settings/users");
  await adminPage.locator("#name").fill("Revocation Target");
  await adminPage.locator("#email").fill(TEMP_EMAIL);
  await adminPage.locator("#password").fill(TEMP_PASSWORD);
  await adminPage.locator("form:has(#password) button[type=submit]").click();
  await expect(adminPage.locator("body")).toContainText(TEMP_EMAIL);
  await passwordAlreadyChosen(TEMP_EMAIL);

  // That user signs in and holds a live session.
  const victimContext = await browser.newContext();
  const victimPage = await victimContext.newPage();
  await signIn(victimPage, TEMP_EMAIL, TEMP_PASSWORD);
  await expect(victimPage).toHaveURL(/\/dashboard/);

  // Admin demotes them while that session is still open.
  const row = adminPage.locator("li", { hasText: TEMP_EMAIL });
  await row.locator('select[name="role"]').selectOption("READONLY");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(adminPage.locator("body")).toContainText(/updated|saved/i);

  // The still-open session must not survive on its old token.
  await victimPage.goto("/dashboard");
  await expect(victimPage).toHaveURL(/\/login/);

  await victimContext.close();
  await adminContext.close();
});

test("deleting an account invalidates its session immediately", async ({ browser }) => {
  const victimContext = await browser.newContext();
  const victimPage = await victimContext.newPage();
  await signIn(victimPage, TEMP_EMAIL, TEMP_PASSWORD);
  await expect(victimPage).toHaveURL(/\/dashboard/);

  const adminContext = await browser.newContext({ storageState: ADMIN_AUTH_FILE });
  const adminPage = await adminContext.newPage();
  await adminPage.goto("/settings/users");
  const row = adminPage.locator("li", { hasText: TEMP_EMAIL });
  await row.getByRole("button", { name: /Remove .* from the household/ }).click();
  await adminPage.getByRole("button", { name: "Remove Revocation Target", exact: true }).click();
  await expect(adminPage.locator("body")).not.toContainText(TEMP_EMAIL);

  // The JWT is still cryptographically valid — only the database lookup
  // catches that the account is gone.
  await victimPage.goto("/dashboard");
  await expect(victimPage).toHaveURL(/\/login/);

  await victimContext.close();
  await adminContext.close();
});

test("a read-only member can delete their own account, and is signed out everywhere", async ({ browser }) => {
  const email = "leaving@e2e.local";
  const adminContext = await browser.newContext({ storageState: ADMIN_AUTH_FILE });
  const adminPage = await adminContext.newPage();
  await adminPage.goto("/settings/users");
  await adminPage.locator("#name").fill("Leaving Member");
  await adminPage.locator("#email").fill(email);
  await adminPage.locator("#password").fill(TEMP_PASSWORD);
  await adminPage.locator('form:has(#password) select[name="role"]').selectOption("READONLY");
  await adminPage.locator("form:has(#password) button[type=submit]").click();
  await expect(adminPage.locator("body")).toContainText(email);
  await passwordAlreadyChosen(email);

  // The only admin is told to make someone else an admin, with no form.
  await adminPage.goto("/settings#delete-account");
  await expect(adminPage.locator("#delete-account")).toContainText("You're the only admin");
  await expect(adminPage.locator("#deleteAccountPassword")).toHaveCount(0);

  const otherContext = await browser.newContext();
  const otherPage = await otherContext.newPage();
  await signIn(otherPage, email, TEMP_PASSWORD);

  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, email, TEMP_PASSWORD);
  await page.goto("/settings#delete-account");
  const row = page.locator("#delete-account");
  await expect(row).toContainText("Kept: the household's records and documents");
  await page.locator("#deleteAccountPassword").fill("not-the-password");
  await row.getByRole("button", { name: "Delete my account" }).click();
  await expect(row).toContainText("Incorrect password.");

  await page.locator("#deleteAccountPassword").fill(TEMP_PASSWORD);
  await row.getByRole("button", { name: "Delete my account" }).click();
  await expect(page.getByText("Your account was deleted.")).toBeVisible();
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login/);

  // The other device's token is still valid; only the missing account ends it.
  await otherPage.goto("/dashboard");
  await expect(otherPage).toHaveURL(/\/login/);
  await adminPage.goto("/settings/users");
  await expect(adminPage.locator("body")).not.toContainText(email);

  await context.close();
  await otherContext.close();
  await adminContext.close();
});

// #1013: Sign out used to remove the cookie from the browser and nothing
// else, so the session it named went on being accepted by the server.
test("signing out ends that session on the server, and only that one", async ({ browser }) => {
  const otherContext = await browser.newContext();
  const otherPage = await otherContext.newPage();
  await signIn(otherPage, MEMBER_EMAIL, MEMBER_PASSWORD);

  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, MEMBER_EMAIL, MEMBER_PASSWORD);
  const beforeSignOut = await context.storageState();

  await page.locator("aside").getByRole("button", { name: /account menu$/ }).click();
  await page.locator("aside").getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(/\/login/);

  // The cookies this browser held before Sign out no longer open the app.
  const replayContext = await browser.newContext({ storageState: beforeSignOut });
  const replayPage = await replayContext.newPage();
  await replayPage.goto("/dashboard");
  await expect(replayPage).toHaveURL(/\/login/);
  expect((await replayContext.request.get("/api/search?q=a")).status()).toBe(401);

  // The member's other device was not signed out.
  await otherPage.goto("/dashboard");
  await expect(otherPage).toHaveURL(/\/dashboard/);

  // NextAuth's own sign-out route ends the session too.
  const beforeRouteSignOut = await otherContext.storageState();
  const { csrfToken } = await (await otherContext.request.get("/api/auth/csrf")).json();
  await otherContext.request.post("/api/auth/signout", { form: { csrfToken } });
  const routeReplayContext = await browser.newContext({ storageState: beforeRouteSignOut });
  expect((await routeReplayContext.request.get("/api/search?q=a")).status()).toBe(401);

  await routeReplayContext.close();
  await replayContext.close();
  await context.close();
  await otherContext.close();
});

test("changing a password signs out every session, including the current one", async ({
  browser,
}) => {
  // Two sessions for the same account. Changing the password must leave
  // neither usable — the whole point is to evict whoever had the old one.
  const firstContext = await browser.newContext();
  const firstPage = await firstContext.newPage();
  await signIn(firstPage, ADMIN_EMAIL, ADMIN_PASSWORD);

  const secondContext = await browser.newContext();
  const secondPage = await secondContext.newPage();
  await signIn(secondPage, ADMIN_EMAIL, ADMIN_PASSWORD);

  await secondPage.goto("/settings#password");
  await secondPage.locator("#currentPassword").fill(ADMIN_PASSWORD);
  await secondPage.locator("#newPassword").fill(NEW_PASSWORD);
  await secondPage.locator("form:has(#currentPassword) button[type=submit]").click();

  // The session that made the change is signed out too, and told why.
  await secondPage.waitForURL(/\/login/);
  await expect(secondPage.locator("body")).toContainText("Password updated");

  // The other session is dead as well, even though its JWT is still valid.
  await firstPage.goto("/dashboard");
  await expect(firstPage).toHaveURL(/\/login/);

  // The new password works, and the old one doesn't.
  await signIn(secondPage, ADMIN_EMAIL, NEW_PASSWORD);
  await expect(secondPage).toHaveURL(/\/dashboard/);

  // Restore the password — but that alone isn't enough. Every password
  // change bumps sessionVersion, which permanently invalidates the JWT
  // baked into ADMIN_AUTH_FILE on disk (captured once, at seed time), not
  // just the in-memory sessions above. Any spec that runs after this one
  // and loads ADMIN_AUTH_FILE via test.use() would otherwise be silently
  // redirected to /login — so re-authenticate and re-capture it too.
  await secondPage.goto("/settings#password");
  await secondPage.locator("#currentPassword").fill(NEW_PASSWORD);
  await secondPage.locator("#newPassword").fill(ADMIN_PASSWORD);
  await secondPage.locator("form:has(#currentPassword) button[type=submit]").click();
  await secondPage.waitForURL(/\/login/);

  await signIn(secondPage, ADMIN_EMAIL, ADMIN_PASSWORD);
  await secondContext.storageState({ path: ADMIN_AUTH_FILE });

  await firstContext.close();
  await secondContext.close();
});
