// #939 — a password an admin chose (a new member without email, or "Set new
// password" on the Members page) must be replaced at the member's next
// sign-in, and only an admin can set one.
import { beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcryptjs";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { auth } from "@/lib/auth";
import { authConfig } from "@/lib/auth.config";
import { isSmtpConfigured } from "@/lib/appSettings";
import { changePassword, createUser, resetPassword, setMemberPassword } from "@/lib/actions/auth";
import { hashToken } from "@/lib/crypto";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {}, CredentialsSignin: class CredentialsSignin extends Error {} }));
vi.mock("@/lib/appSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/appSettings")>()),
  isSmtpConfigured: vi.fn(async () => false),
}));

const db = setupTestDb();

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

function signedInAs(user: { id: string; role: string } | null) {
  vi.mocked(auth).mockResolvedValue((user ? { user, expires: "" } : null) as never);
}

const TEMP = "temporary-password-1";
const fresh = (id: string) => db.prisma.user.findUniqueOrThrow({ where: { id } });

let admin: { id: string; role: "ADMIN" };
let member: Awaited<ReturnType<typeof createTestUser>>;

beforeEach(async () => {
  vi.mocked(isSmtpConfigured).mockResolvedValue(false);
  admin = { id: (await createTestUser({ role: "ADMIN" })).id, role: "ADMIN" };
  member = await createTestUser({ name: "Piet" });
  signedInAs(admin);
});

describe("adding a member without email", () => {
  it("makes them choose their own password at first sign-in", async () => {
    const result = await createUser(null, form({ name: "Marge", email: "marge@example.test", password: TEMP }));
    expect(result).toMatchObject({ success: expect.stringContaining("Marge was added.") });
    const created = await db.prisma.user.findUniqueOrThrow({ where: { email: "marge@example.test" } });
    expect(created.mustChangePassword).toBe(true);
  });
});

describe("setMemberPassword", () => {
  it("sets a temporary password, signs them out everywhere and removes passkeys and push, keeping two-factor", async () => {
    await db.prisma.user.update({ where: { id: member.id }, data: { totpEnabled: true, totpSecret: "secret" } });
    await db.prisma.passkeyCredential.create({
      data: { userId: member.id, credentialId: "piet", publicKey: Buffer.from([1]), counter: 0, transports: "[]" },
    });
    await db.prisma.pushSubscription.create({
      data: { userId: member.id, endpoint: "https://push.example.test/piet", p256dh: "k", auth: "a" },
    });
    const before = await fresh(member.id);

    expect(await setMemberPassword(member.id, null, form({ password: TEMP }))).toEqual({
      success: "New password set. Piet will choose their own when they next sign in.",
    });

    const after = await fresh(member.id);
    expect(await bcrypt.compare(TEMP, after.passwordHash)).toBe(true);
    expect(after.mustChangePassword).toBe(true);
    expect(after.sessionVersion).toBe(before.sessionVersion + 1);
    expect(after.totpEnabled).toBe(true);
    expect(await db.prisma.passkeyCredential.count({ where: { userId: member.id } })).toBe(0);
    expect(await db.prisma.pushSubscription.count({ where: { userId: member.id } })).toBe(0);
    const events = await db.prisma.securityEventLog.findMany({ where: { type: "PASSWORD_SET_BY_ADMIN" } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ userId: member.id, email: member.email });
    expect(events[0].detail).toContain(admin.id);
    expect(events[0].detail).not.toContain(TEMP);
  });

  it.each([
    ["signed out", null],
    ["a member", "MEMBER"],
    ["a read-only member", "READONLY"],
  ] as const)("refuses %s and leaves the account alone", async (_label, role) => {
    signedInAs(role ? { id: (await createTestUser({ role })).id, role } : null);

    expect(await setMemberPassword(member.id, null, form({ password: TEMP }))).toEqual({
      error: "Only admins can set a member's password.",
    });
    expect(await fresh(member.id)).toEqual(member);
    expect(await db.prisma.securityEventLog.count()).toBe(0);
  });

  it("refuses an admin's own account, which changes from My account", async () => {
    expect(await setMemberPassword(admin.id, null, form({ password: TEMP }))).toEqual({
      error: "Change your own password from My account.",
    });
  });

  it("refuses when email is set up, where the member resets it themselves", async () => {
    vi.mocked(isSmtpConfigured).mockResolvedValue(true);
    expect(await setMemberPassword(member.id, null, form({ password: TEMP }))).toMatchObject({
      error: expect.stringContaining("Forgot your password?"),
    });
    expect(await fresh(member.id)).toEqual(member);
  });

  it("refuses a short password and an id that doesn't exist", async () => {
    expect(await setMemberPassword(member.id, null, form({ password: "short" }))).toMatchObject({
      error: "Password must be at least 8 characters",
    });
    expect(await fresh(member.id)).toEqual(member);
    expect(await setMemberPassword("not-a-user", null, form({ password: TEMP }))).toEqual({ error: "User not found." });
  });
});

describe("replacing a temporary password", () => {
  beforeEach(async () => {
    await db.prisma.user.update({
      where: { id: member.id },
      data: { passwordHash: await bcrypt.hash(TEMP, 4), mustChangePassword: true },
    });
    signedInAs({ id: member.id, role: "MEMBER" });
  });

  it("refuses the temporary password itself", async () => {
    expect(await changePassword(null, form({ currentPassword: TEMP, newPassword: TEMP }))).toEqual({
      error: "Choose a password different from the temporary one.",
      field: "newPassword",
    });
    expect((await fresh(member.id)).mustChangePassword).toBe(true);
  });

  it("clears the flag once a new password is chosen", async () => {
    expect(await changePassword(null, form({ currentPassword: TEMP, newPassword: "my-own-password-2" }))).toEqual({
      success: "Password updated.",
    });
    expect((await fresh(member.id)).mustChangePassword).toBe(false);
  });

  it("clears the flag when the member sets a password from a reset link", async () => {
    await db.prisma.passwordResetToken.create({
      data: { tokenHash: hashToken("raw"), userId: member.id, purpose: "RESET", expiresAt: new Date(Date.now() + 60_000) },
    });
    await resetPassword("raw", null, form({ password: "my-own-password-2" }));
    expect((await fresh(member.id)).mustChangePassword).toBe(false);
  });
});

describe("the session", () => {
  it("carries the flag, so the app layout can send the member to /change-password", () => {
    const session = authConfig.callbacks!.session!({
      session: { user: { id: "", role: "MEMBER" }, expires: "" },
      token: { sub: member.id, role: "MEMBER", mustChangePassword: true },
    } as never) as { user: { mustChangePassword?: boolean } };
    expect(session.user.mustChangePassword).toBe(true);
  });
});
