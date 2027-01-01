import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { hashToken } from "@/lib/crypto";
import bcrypt from "bcryptjs";
import { resetPassword, acceptInvitation, changePassword } from "@/lib/actions/auth";
import { auth, signIn, signOut } from "@/lib/auth";

// #372 — a reset or invitation link signs you in after setting the password
// (unless two-factor is on), so the link itself has to be strictly one-time:
// used or expired links are refused, two requests racing on one link can't
// both succeed, and every earlier session is signed out.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
// changePassword and logout read the session with authIncludingPasswordChangeDue (#939).
vi.mock("@/lib/auth", () => {
  const auth = vi.fn();
  return { auth, authIncludingPasswordChangeDue: auth, signIn: vi.fn(), signOut: vi.fn() };
});
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {}, CredentialsSignin: class CredentialsSignin extends Error {} }));

const db = setupTestDb();
const HOUR = 60 * 60 * 1000;
let userId: string;

beforeEach(async () => {
  vi.mocked(signIn).mockReset();
  userId = (await createTestUser()).id;
});

async function link(raw: string, purpose: "RESET" | "INVITE", opts: { expiresAt?: Date; usedAt?: Date } = {}) {
  await db.prisma.passwordResetToken.create({
    data: {
      tokenHash: hashToken(raw),
      userId,
      purpose,
      expiresAt: opts.expiresAt ?? new Date(Date.now() + HOUR),
      usedAt: opts.usedAt ?? null,
    },
  });
  return raw;
}

function password(value = "a-new-long-password-1") {
  const fd = new FormData();
  fd.set("password", value);
  return fd;
}

const user = () => db.prisma.user.findUniqueOrThrow({ where: { id: userId } });

describe("password reset links", () => {
  it("remove the member's passkeys, so one added from a hijacked session stops working (#703)", async () => {
    const other = await createTestUser();
    const passkey = (owner: string, credentialId: string) => ({
      userId: owner,
      credentialId,
      publicKey: Buffer.from([1]),
      counter: 0,
      transports: "[]",
    });
    await db.prisma.passkeyCredential.create({ data: passkey(userId, "mine") });
    await db.prisma.passkeyCredential.create({ data: passkey(other.id, "theirs") });

    await resetPassword(await link("reset-passkeys", "RESET"), null, password());

    expect(await db.prisma.passkeyCredential.count({ where: { userId } })).toBe(0);
    expect(await db.prisma.passkeyCredential.count({ where: { userId: other.id } })).toBe(1);
  });

  it("set the password and sign out earlier sessions, without signing the user in", async () => {
    const token = await link("reset-ok", "RESET");
    const before = await user();

    expect(await resetPassword(token, null, password())).toEqual({ success: "Password updated. You can now sign in." });

    const after = await user();
    expect(after.passwordHash).not.toBe(before.passwordHash);
    expect(after.sessionVersion).toBe(before.sessionVersion + 1);
    expect(signIn).not.toHaveBeenCalled();
    expect(await resetPassword(token, null, password())).toEqual({ error: "This reset link is invalid or has expired." });
  });

  it("refuse a used or expired link without touching the account", async () => {
    const used = await link("reset-used", "RESET", { usedAt: new Date() });
    const expired = await link("reset-expired", "RESET", { expiresAt: new Date(Date.now() - 1000) });
    const before = await user();

    expect(await resetPassword(used, null, password())).toEqual({ error: "This reset link is invalid or has expired." });
    expect(await resetPassword(expired, null, password())).toEqual({ error: "This reset link is invalid or has expired." });

    expect(await user()).toEqual(before);
    expect(signIn).not.toHaveBeenCalled();
  });

  it("let only one of two requests racing on the same link set a password", async () => {
    const token = await link("reset-race", "RESET");
    const before = await user();

    const results = await Promise.all([
      resetPassword(token, null, password("first-long-password-1")),
      resetPassword(token, null, password("second-long-password-2")),
    ]);

    expect(results.filter((r) => r?.success)).toHaveLength(1);
    expect(results.filter((r) => r?.error)).toHaveLength(1);
    expect((await user()).sessionVersion).toBe(before.sessionVersion + 1);
  });

  it("don't sign in an account with two-factor on either", async () => {
    await db.prisma.user.update({ where: { id: userId }, data: { totpEnabled: true } });
    const token = await link("reset-totp", "RESET");

    expect(await resetPassword(token, null, password())).toEqual({ success: "Password updated. You can now sign in." });
    expect(signIn).not.toHaveBeenCalled();
  });

  it("refuse the member's own email address or a common password, and stay usable (#944)", async () => {
    const { email, passwordHash } = await user();
    const reset = await link("reset-own-email", "RESET");
    const invite = await link("invite-own-email", "INVITE");
    const ownEmail = { error: "Your password can't be your email address." };

    expect(await resetPassword(reset, null, password(email.toUpperCase()))).toEqual(ownEmail);
    expect(await acceptInvitation(invite, null, password(` ${email} `))).toEqual(ownEmail);
    expect((await resetPassword(reset, null, password("Password123")))?.error).toMatch(/too common/);
    expect((await user()).passwordHash).toBe(passwordHash);
    expect(signIn).not.toHaveBeenCalled();

    // A refusal doesn't spend the link.
    expect((await acceptInvitation(invite, null, password()))?.success).toBeTruthy();
  });

  it("can't be used as an invitation, and an invitation can't be used twice", async () => {
    const reset = await link("reset-as-invite", "RESET");
    expect(await acceptInvitation(reset, null, password())).toEqual({ error: "This invitation link is invalid or has expired." });

    const invite = await link("invite-once", "INVITE");
    expect((await acceptInvitation(invite, null, password()))?.success).toBeTruthy();
    expect(await acceptInvitation(invite, null, password())).toEqual({ error: "This invitation link is invalid or has expired." });
  });
});

describe("changing the password while signed in", () => {
  async function change() {
    await db.prisma.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash("old-long-password-1", 4) } });
    vi.mocked(auth).mockResolvedValue({ user: { id: userId, role: "MEMBER" } } as never);
    vi.mocked(signOut).mockReset();
    const fd = new FormData();
    fd.set("currentPassword", "old-long-password-1");
    fd.set("newPassword", "new-long-password-2");
    return changePassword(null, fd);
  }

  it("keeps the member's passkeys and says so on the login page (#703)", async () => {
    await db.prisma.passkeyCredential.create({
      data: { userId, credentialId: "mine", publicKey: Buffer.from([1]), counter: 0, transports: "[]" },
    });
    expect(await change()).toEqual({ success: "Password updated." });
    expect(await db.prisma.passkeyCredential.count({ where: { userId } })).toBe(1);
    expect(signOut).toHaveBeenCalledWith({ redirectTo: "/login?passwordChanged=1&passkeysKept=1" });
  });

  it("doesn't mention passkeys to a member who has none", async () => {
    await change();
    expect(signOut).toHaveBeenCalledWith({ redirectTo: "/login?passwordChanged=1" });
  });
});
