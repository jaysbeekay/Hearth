import { createHash, randomBytes, randomUUID } from "crypto";
import { test, expect, type Browser } from "@playwright/test";
import { openTestDb } from "../db";
import { ADMIN_AUTH_FILE } from "../env";

test.use({ storageState: ADMIN_AUTH_FILE });

test.describe("password reset and invitation flows", () => {
  // #261: SMTP isn't configured in this e2e environment, so createUser takes
  // the password-based branch (an admin sets the new member's password
  // directly) rather than the email-invitation branch — the same path
  // 12-session-revocation.spec.ts's "Revocation Target" setup already relies
  // on. There's no way to reach the email-invitation/APP_URL-check branch
  // without SMTP configured, so this covers the branch that's actually live.
  test("an admin can add a household member by setting their password directly", async ({
    page,
  }) => {
    await page.goto("/settings/users");
    await page.locator("#name").fill("Auth Flow Test User");
    await page.locator("#email").fill("auth-flow-test@e2e.local");
    await page.locator("#password").fill("TestPassword123!");
    await page.locator('form:has(#password) button[type=submit]').click();

    await expect(page.locator("body")).toContainText("Auth Flow Test User was added.");
    await expect(page.locator("body")).toContainText("auth-flow-test@e2e.local");
  });

  // /forgot-password's form is gated on SMTP being configured (there'd be
  // nowhere for a reset email to come from otherwise — LoginForm hides its
  // "Forgot your password?" link on the same condition) — with no SMTP_*
  // set here, the whole request/email/reset-link round trip is unreachable
  // through the UI in this environment. What's still live and worth
  // covering: the graceful degradation message this page shows instead, and
  // the reset-password page's invalid-token rendering, which doesn't depend
  // on SMTP at all. The actual single-use/expiry token logic is
  // unit-tested directly (tests/unit/auth-tokens.test.ts).
  test("forgot-password degrades gracefully without SMTP configured, and an invalid reset token is rejected", async ({
    page,
  }) => {
    await page.goto("/forgot-password");
    await expect(page.locator("body")).toContainText(
      "Password reset emails aren't set up for this household yet.",
    );
    await expect(page.locator("#email")).toHaveCount(0);
    // #810 — a sole admin has nobody to ask, so the page points at recovery.
    const recovery = page.getByRole("link", { name: "see how to reset it" });
    await expect(recovery).toHaveAttribute("href", /#locked-out-of-your-own-hearth$/);

    await page.context().clearCookies();
    await page.goto("/login");
    await expect(recovery).toHaveAttribute("href", /#locked-out-of-your-own-hearth$/);

    await page.goto("/reset-password/not-a-real-token");
    await expect(page.locator("body")).toContainText(
      "This reset link is invalid or has expired.",
    );
  });

  // #372 — with SMTP off the invite and reset emails can't be sent, so these
  // seed the one-time token straight into the database (hashed, as the app
  // stores it) and follow the link a member would get.
  async function seedTokenFor(purpose: "INVITE" | "RESET", email: string, name: string, totpEnabled = false) {
    const db = openTestDb();
    await db.execute({ sql: "DELETE FROM users WHERE email = ?", args: [email] });
    const userId = randomUUID();
    const now = new Date().toISOString().replace("Z", "+00:00");
    const expires = new Date(Date.now() + 60 * 60 * 1000).toISOString().replace("Z", "+00:00");
    await db.execute({
      sql: "INSERT INTO users (id, name, email, passwordHash, role, totpEnabled, createdAt) VALUES (?, ?, ?, ?, 'MEMBER', ?, ?)",
      // Not a usable bcrypt hash: the invite or reset sets the real one.
      args: [userId, name, email, "!", totpEnabled ? 1 : 0, now],
    });
    const token = randomBytes(32).toString("hex");
    await db.execute({
      sql: "INSERT INTO password_reset_tokens (id, token, userId, purpose, expiresAt, createdAt) VALUES (?, ?, ?, ?, ?, ?)",
      args: [randomUUID(), createHash("sha256").update(token).digest("hex"), userId, purpose, expires, now],
    });
    return {
      token,
      cleanup: async () => {
        await db.execute({ sql: "DELETE FROM users WHERE id = ?", args: [userId] });
        db.close();
      },
    };
  }

  async function signedOutPage(browser: Browser) {
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
    return { context, page: await context.newPage() };
  }

  test("accepting an invitation signs the member in on Upcoming with a one-time welcome", async ({ browser }) => {
    const { token, cleanup } = await seedTokenFor("INVITE", "invite-372@e2e.local", "Invite Flow Member");
    const { context, page } = await signedOutPage(browser);
    try {
      await page.goto(`/accept-invitation/${token}`);
      await page.locator("#password").fill("InvitePassw0rd!372");
      await page.getByRole("button", { name: "Set password" }).click();
      await page.waitForURL(/\/calendar\?welcome=1$/);
      await expect(page.getByRole("heading", { name: "Upcoming", level: 1 })).toBeVisible();

      const welcome = page.getByRole("status").filter({ hasText: "Welcome." });
      await expect(welcome).toContainText("You're a Member of this household.");
      await expect(welcome).toContainText("You can add, edit, and delete shared household records.");
      await welcome.getByRole("button", { name: "Dismiss welcome" }).click();
      await expect(welcome).toHaveCount(0);
      await page.reload();
      await expect(page.getByRole("heading", { name: "Upcoming", level: 1 })).toBeVisible();
      await expect(page.getByText("You're a Member of this household.")).toHaveCount(0);

      // The link is spent.
      await page.goto(`/accept-invitation/${token}`);
      await expect(page.locator("body")).toContainText("This invitation link is invalid or has expired.");
    } finally {
      await context.close();
      await cleanup();
    }
  });

  test("resetting a password sends the person to sign in with the new one", async ({ browser }) => {
    const { token, cleanup } = await seedTokenFor("RESET", "reset-372@e2e.local", "Reset Flow Member");
    const { context, page } = await signedOutPage(browser);
    try {
      await page.goto(`/reset-password/${token}`);
      await page.locator("#password").fill("ResetPassw0rd!372");
      await page.getByRole("button", { name: "Reset password" }).click();
      await expect(page.locator("body")).toContainText("Password updated. You can now sign in.");
      await page.getByRole("link", { name: "Continue to sign in" }).click();
      await page.waitForURL(/\/login$/);
      await page.locator("#email").fill("reset-372@e2e.local");
      await page.locator("#password").fill("ResetPassw0rd!372");
      await Promise.all([
        page.waitForURL(/\/dashboard$/),
        page.getByRole("button", { name: "Sign in", exact: true }).click(),
      ]);
    } finally {
      await context.close();
      await cleanup();
    }
  });

  test("resetting a password with two-factor on still asks for the code at sign-in", async ({ browser }) => {
    const { token, cleanup } = await seedTokenFor("RESET", "reset-totp-372@e2e.local", "Reset TOTP Member", true);
    const { context, page } = await signedOutPage(browser);
    try {
      await page.goto(`/reset-password/${token}`);
      await page.locator("#password").fill("ResetPassw0rd!372");
      await page.getByRole("button", { name: "Reset password" }).click();
      await expect(page.locator("body")).toContainText("Password updated. You can now sign in.");
      expect(new URL(page.url()).pathname).toBe(`/reset-password/${token}`);
    } finally {
      await context.close();
      await cleanup();
    }
  });

  // #939 — a password the admin chose is replaced at first sign-in, and an
  // admin can set a new one for a locked-out member, which asks again.
  test("a member must replace an admin-chosen password, at first sign-in and after an admin sets a new one", async ({
    page: adminPage,
    browser,
  }) => {
    const email = "temp-939@e2e.local";
    const db = openTestDb();
    await db.execute({ sql: "DELETE FROM users WHERE email = ?", args: [email] });
    const { context, page } = await signedOutPage(browser);

    async function signIn(password: string, landing: RegExp) {
      await page.goto("/login");
      await page.locator("#email").fill(email);
      await page.locator("#password").fill(password);
      await Promise.all([page.waitForURL(landing), page.getByRole("button", { name: "Sign in", exact: true }).click()]);
    }

    async function replace(current: string, next: string) {
      await page.locator("#currentPassword").fill(current);
      await page.locator("#newPassword").fill(next);
      await page.getByRole("button", { name: "Update password" }).click();
    }

    try {
      await adminPage.goto("/settings/users");
      await adminPage.locator("#name").fill("Temp Password Member");
      await adminPage.locator("#email").fill(email);
      await adminPage.locator("#password").fill("AdminChose!939");
      await adminPage.locator("form:has(#password) button[type=submit]").click();
      await expect(adminPage.locator("main")).toContainText("Temp Password Member was added.");

      await signIn("AdminChose!939", /\/change-password$/);
      await expect(page.getByRole("heading", { name: "Choose your own password", level: 1 })).toBeVisible();
      await page.goto("/contracts");
      await expect(page).toHaveURL(/\/change-password$/);
      // Not only pages: no API route acts as the member either.
      expect((await page.request.get("/api/search?q=x")).status()).toBe(403);
      // Nor a server action posted from another page.
      expect((await page.request.post("/dashboard", { headers: { "next-action": "0" } })).status()).toBe(403);

      await replace("AdminChose!939", "AdminChose!939");
      await expect(page.locator("main")).toContainText("Choose a password different from the temporary one.");
      await replace("AdminChose!939", "MyOwnPassw0rd!939");
      await page.waitForURL(/\/login\?passwordChanged=1/);
      await signIn("MyOwnPassw0rd!939", /\/dashboard$/);
      await page.goto("/change-password");
      await expect(page).toHaveURL(/\/dashboard$/);

      // The member forgets it; the admin sets a new one.
      await adminPage.goto("/settings/users");
      const row = adminPage.locator("li", { hasText: email });
      await row.getByRole("button", { name: "Set new password" }).click();
      await row.getByLabel("New temporary password for Temp Password Member").fill("AdminAgain!939");
      await row.getByRole("button", { name: "Set password" }).click();
      await expect(row).toContainText("New password set.");

      // Their open session ends, and the next sign-in asks again.
      await page.goto("/dashboard");
      await expect(page).toHaveURL(/\/login/);
      await signIn("AdminAgain!939", /\/change-password$/);
    } finally {
      await context.close();
      await db.execute({ sql: "DELETE FROM users WHERE email = ?", args: [email] });
      db.close();
    }
  });
});
