// #939 — an admin sets a new temporary password for a member or read-only
// user who is locked out. Other admins are reset with the server command
// (#810), never here.
import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { setMemberPassword } from "@/lib/actions/auth";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(), authIncludingPasswordChangeDue: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {}, CredentialsSignin: class CredentialsSignin extends Error {} }));

setupTestDb();

const TEMPORARY = "temporary-password-1";

type Role = "ADMIN" | "MEMBER" | "READONLY";

function password(value: string): FormData {
  const data = new FormData();
  data.set("password", value);
  return data;
}

async function signedInAs(role: Role) {
  const user = await createTestUser({ role });
  vi.mocked(auth).mockResolvedValue({ user: { id: user.id, role }, expires: "" } as never);
  return user;
}

/** A member with a password of their own, a passkey, two-factor and a push device. */
async function lockedOutMember(role: Role = "MEMBER") {
  const user = await createTestUser({ role });
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: "their-own-hash", totpEnabled: true, totpSecret: "secret", totpRecoveryCodes: "codes" },
  });
  await prisma.passkeyCredential.create({
    data: { userId: user.id, credentialId: `cred-${user.id}`, publicKey: Buffer.from([1, 2, 3]) },
  });
  await prisma.pushSubscription.create({
    data: { userId: user.id, endpoint: `https://push.example.test/${user.id}`, p256dh: "k", auth: "a" },
  });
  return user;
}

const stored = (id: string) => prisma.user.findUniqueOrThrow({ where: { id } });

async function expectUntouched(id: string) {
  const user = await stored(id);
  expect(user.passwordHash).toBe("their-own-hash");
  expect(user.mustChangePassword).toBe(false);
  expect(user.sessionVersion).toBe(0);
  expect(await prisma.securityEventLog.count()).toBe(0);
}

beforeEach(() => {
  vi.mocked(auth).mockReset();
});

describe("setMemberPassword (#939)", () => {
  it("sets a temporary password for a member and a read-only user", async () => {
    const admin = await signedInAs("ADMIN");
    for (const role of ["MEMBER", "READONLY"] as const) {
      const target = await lockedOutMember(role);
      expect(await setMemberPassword(target.id, null, password(TEMPORARY))).toEqual({
        success: `${target.name} has a new temporary password. They'll choose their own when they next sign in.`,
      });

      const after = await stored(target.id);
      expect(await bcrypt.compare(TEMPORARY, after.passwordHash), role).toBe(true);
      // Has to be changed at next sign-in, and every session is signed out.
      expect(after.mustChangePassword).toBe(true);
      expect(after.sessionVersion).toBe(1);
      expect(await prisma.pushSubscription.count({ where: { userId: target.id } })).toBe(0);
      // Passkeys and two-factor stay.
      expect(await prisma.passkeyCredential.count({ where: { userId: target.id } })).toBe(1);
      expect(after).toMatchObject({ totpEnabled: true, totpSecret: "secret", totpRecoveryCodes: "codes", role });

      const events = await prisma.securityEventLog.findMany({ where: { userId: target.id } });
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        type: "PASSWORD_CHANGED",
        email: target.email,
        detail: `temporary password set by an admin (${admin.id})`,
      });
      expect(JSON.stringify(events)).not.toContain(TEMPORARY);
    }
  });

  it("ends a reset link the member asked for earlier, so it can't undo the reset", async () => {
    await signedInAs("ADMIN");
    const target = await lockedOutMember();
    const other = await lockedOutMember();
    const link = (userId: string, purpose: "RESET" | "INVITE") =>
      prisma.passwordResetToken.create({
        data: { userId, purpose, tokenHash: `${purpose}-${userId}`, expiresAt: new Date(Date.now() + 3_600_000) },
      });
    const reset = await link(target.id, "RESET");
    const invitation = await link(target.id, "INVITE");
    const someoneElses = await link(other.id, "RESET");

    await setMemberPassword(target.id, null, password(TEMPORARY));

    const usedAt = async (id: string) => (await prisma.passwordResetToken.findUniqueOrThrow({ where: { id } })).usedAt;
    expect(await usedAt(reset.id)).toBeInstanceOf(Date);
    expect(await usedAt(someoneElses.id)).toBeNull();
    // An open invitation is left as it was: whether to end it too is with the owner.
    expect(await usedAt(invitation.id)).toBeNull();
  });

  it("leaves a reset link alone when the reset is refused", async () => {
    await signedInAs("MEMBER");
    const target = await lockedOutMember();
    const reset = await prisma.passwordResetToken.create({
      data: { userId: target.id, purpose: "RESET", tokenHash: "kept", expiresAt: new Date(Date.now() + 3_600_000) },
    });
    await setMemberPassword(target.id, null, password(TEMPORARY));
    expect((await prisma.passwordResetToken.findUniqueOrThrow({ where: { id: reset.id } })).usedAt).toBeNull();
  });

  it("refuses when signed out, and from a member or read-only user", async () => {
    const target = await lockedOutMember();
    vi.mocked(auth).mockResolvedValue(null as never);
    expect(await setMemberPassword(target.id, null, password(TEMPORARY))).toEqual({
      error: "Only admins can set a member's password.",
    });
    for (const role of ["MEMBER", "READONLY"] as const) {
      await signedInAs(role);
      expect(await setMemberPassword(target.id, null, password(TEMPORARY)), role).toEqual({
        error: "Only admins can set a member's password.",
      });
    }
    await expectUntouched(target.id);
  });

  it("refuses another admin's account", async () => {
    await signedInAs("ADMIN");
    const other = await lockedOutMember("ADMIN");
    expect(await setMemberPassword(other.id, null, password(TEMPORARY))).toEqual({
      error: "An admin's password can't be set here. Use the server's reset-password command.",
    });
    await expectUntouched(other.id);
  });

  it("refuses the admin's own account", async () => {
    const admin = await signedInAs("ADMIN");
    await prisma.user.update({ where: { id: admin.id }, data: { passwordHash: "their-own-hash" } });
    expect(await setMemberPassword(admin.id, null, password(TEMPORARY))).toEqual({
      error: "Change your own password in Settings.",
    });
    await expectUntouched(admin.id);
  });

  it("refuses a malformed id and one that doesn't exist", async () => {
    await signedInAs("ADMIN");
    const target = await lockedOutMember();
    for (const id of ["", "no-such-user", "../../etc/passwd", "' OR 1=1 --", 42, null, { id: target.id }]) {
      expect(await setMemberPassword(id as never, null, password(TEMPORARY)), String(id)).toEqual({
        error: "User not found.",
      });
    }
    await expectUntouched(target.id);
  });

  it("refuses a password the shared rule refuses", async () => {
    await signedInAs("ADMIN");
    const target = await lockedOutMember();
    for (const weak of ["", "short-7"]) {
      expect(await setMemberPassword(target.id, null, password(weak))).toMatchObject({
        error: expect.any(String),
        field: "password",
      });
    }
    expect(await setMemberPassword(target.id, null, new FormData())).toMatchObject({ error: expect.any(String) });
    await expectUntouched(target.id);
  });
});
