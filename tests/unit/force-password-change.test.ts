// #939 — a "Temporary password" an admin chooses for a new member must be
// changed at first sign-in. These cover who gets the marker and what clears it.
import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { auth, authIncludingPasswordChangeDue, signIn, signOut } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isSmtpConfigured } from "@/lib/appSettings";
import { sendInvitationEmail } from "@/lib/notifications/email";
import { __clearAllRateLimits } from "@/lib/rateLimit";
import { acceptInvitation, changePassword, createUser, login, setupAdmin } from "@/lib/actions/auth";

vi.hoisted(() => {
  process.env.APP_URL = "http://localhost:3000";
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(),
  authIncludingPasswordChangeDue: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {}, CredentialsSignin: class CredentialsSignin extends Error {} }));
vi.mock("@/lib/appSettings", async (original) => ({
  ...(await original<typeof import("@/lib/appSettings")>()),
  isSmtpConfigured: vi.fn(),
}));
vi.mock("@/lib/notifications/email", () => ({ sendInvitationEmail: vi.fn(), sendPasswordResetEmail: vi.fn() }));

setupTestDb();

const TEMPORARY = "temporary-password-1";
const OWN = "my-own-password-2";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const byEmail = (email: string) => prisma.user.findUniqueOrThrow({ where: { email } });

beforeEach(() => {
  __clearAllRateLimits();
  vi.mocked(signOut).mockReset();
  vi.mocked(sendInvitationEmail).mockReset();
  vi.mocked(isSmtpConfigured).mockResolvedValue(false);
});

describe("who must change their password (#939)", () => {
  beforeEach(async () => {
    const admin = await createTestUser({ role: "ADMIN" });
    vi.mocked(auth).mockResolvedValue({ user: { id: admin.id, role: "ADMIN" }, expires: "" } as never);
  });

  it("marks a member created with an admin-chosen temporary password", async () => {
    for (const role of ["MEMBER", "READONLY"]) {
      const email = `${role.toLowerCase()}@example.test`;
      expect(await createUser(null, form({ name: "Piet", email, password: TEMPORARY, role }))).toMatchObject({
        success: expect.any(String),
      });
      expect((await byEmail(email)).mustChangePassword, role).toBe(true);
    }
  });

  it("doesn't mark a member invited by email, who sets their own password", async () => {
    vi.mocked(isSmtpConfigured).mockResolvedValue(true);
    const email = "invited@example.test";
    expect(await createUser(null, form({ name: "Invited", email, role: "MEMBER" }))).toMatchObject({
      success: expect.any(String),
    });
    expect((await byEmail(email)).mustChangePassword).toBe(false);

    const link = vi.mocked(sendInvitationEmail).mock.calls[0][1];
    await acceptInvitation(link.split("/").pop()!, null, form({ password: OWN }));
    expect((await byEmail(email)).mustChangePassword).toBe(false);
  });

  it("leaves members who already exist alone", async () => {
    const existing = await createTestUser();
    expect((await byEmail(existing.email)).mustChangePassword).toBe(false);
  });
});

describe("the first admin (#939)", () => {
  it("isn't marked by setup", async () => {
    await setupAdmin(null, form({ name: "Admin", email: "admin@example.test", password: OWN, currency: "AUD" }));
    expect((await byEmail("admin@example.test")).mustChangePassword).toBe(false);
  });
});

describe("signing in (#939)", () => {
  const landing = async (email: string) => {
    vi.mocked(signIn).mockReset();
    await login(null, form({ email, password: TEMPORARY }));
    return (vi.mocked(signIn).mock.calls[0][1] as { redirectTo?: string }).redirectTo;
  };

  it("lands a member on a temporary password on the change-password step, and nobody else", async () => {
    const marked = await createTestUser();
    await prisma.user.update({ where: { id: marked.id }, data: { mustChangePassword: true } });
    const unmarked = await createTestUser();

    expect(await landing(marked.email)).toBe("/change-password");
    expect(await landing(unmarked.email)).toBe("/dashboard");
    expect(await landing("nobody@example.test")).toBe("/dashboard");
  });
});

describe("changing a temporary password (#939)", () => {
  async function memberWithTemporaryPassword(role: "MEMBER" | "READONLY" = "MEMBER") {
    const user = await createTestUser({ role });
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await bcrypt.hash(TEMPORARY, 4), mustChangePassword: true },
    });
    // auth() refuses this member everywhere else; only this one sees them.
    vi.mocked(auth).mockResolvedValue(null as never);
    vi.mocked(authIncludingPasswordChangeDue).mockResolvedValue({ user: { id: user.id, role, mustChangePassword: true }, expires: "" } as never);
    return user;
  }

  const change = (currentPassword: string, newPassword: string) =>
    changePassword(null, form({ currentPassword, newPassword }));

  it("clears the marker, signs every session out and writes the Security log", async () => {
    for (const role of ["MEMBER", "READONLY"] as const) {
      const user = await memberWithTemporaryPassword(role);
      await change(TEMPORARY, OWN);

      const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(after.mustChangePassword, role).toBe(false);
      expect(after.sessionVersion).toBe(user.sessionVersion + 1);
      expect(await bcrypt.compare(OWN, after.passwordHash)).toBe(true);
      expect(await prisma.securityEventLog.count({ where: { userId: user.id, type: "PASSWORD_CHANGED" } })).toBe(1);
    }
    expect(signOut).toHaveBeenCalledTimes(2);
    expect(signOut).toHaveBeenLastCalledWith({ redirectTo: "/login?passwordChanged=1" });
  });

  it("refuses the member's own email address or a common password as the new one (#944)", async () => {
    const user = await memberWithTemporaryPassword();
    expect(await change(TEMPORARY, user.email.toUpperCase())).toEqual({
      error: "Your password can't be your email address.",
      field: "newPassword",
    });
    expect((await change(TEMPORARY, "Qwerty123"))?.error).toMatch(/too common/);

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.mustChangePassword).toBe(true);
    expect(await bcrypt.compare(TEMPORARY, after.passwordHash)).toBe(true);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("refuses a wrong temporary password and keeps the marker", async () => {
    const user = await memberWithTemporaryPassword();
    expect(await change("not-the-temporary-one", OWN)).toEqual({ error: "Current password is incorrect." });

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.mustChangePassword).toBe(true);
    expect(await bcrypt.compare(TEMPORARY, after.passwordHash)).toBe(true);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("refuses the temporary password as the new one", async () => {
    const user = await memberWithTemporaryPassword();
    expect(await change(TEMPORARY, TEMPORARY)).toEqual({
      error: "Choose a password that's different from the temporary one.",
      field: "newPassword",
    });

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.mustChangePassword).toBe(true);
    expect(after.sessionVersion).toBe(user.sessionVersion);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("refuses when signed out", async () => {
    vi.mocked(authIncludingPasswordChangeDue).mockResolvedValue(null as never);
    expect(await change(TEMPORARY, OWN)).toEqual({ error: "Not signed in." });
  });
});
