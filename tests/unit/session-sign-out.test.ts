import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { auth, signOut } from "@/lib/auth";
import { logout } from "@/lib/actions/auth";
import { endSession, endSessionOfToken, liveSessionUser } from "@/lib/sessionRevocation";

// #1013 — signing out ends that one session on the server, so its token is
// refused afterwards while the member's other sessions go on.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
// logout reads the session with authIncludingPasswordChangeDue (#939).
vi.mock("@/lib/auth", () => {
  const auth = vi.fn();
  return { auth, authIncludingPasswordChangeDue: auth, signIn: vi.fn(), signOut: vi.fn() };
});
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {}, CredentialsSignin: class CredentialsSignin extends Error {} }));

const db = setupTestDb();

function signedInAs(id: string, sessionId?: string) {
  vi.mocked(auth).mockResolvedValue({ user: { id, role: "MEMBER" }, sessionId } as never);
}

beforeEach(() => {
  vi.mocked(auth).mockReset();
  vi.mocked(signOut).mockReset();
});

describe("the session check", () => {
  it("accepts a live session and reports the account's current role", async () => {
    const user = await createTestUser({ role: "READONLY" });
    expect(await liveSessionUser({ sub: user.id, sv: 0, sid: "this-browser" })).toEqual({
      role: "READONLY",
      mustChangePassword: false,
    });
  });

  it("refuses a token with no account, a deleted account, or an old sessionVersion", async () => {
    const user = await createTestUser();
    expect(await liveSessionUser({ sv: 0, sid: "this-browser" })).toBeNull();
    expect(await liveSessionUser({ sub: "no-such-user", sv: 0, sid: "this-browser" })).toBeNull();
    expect(await liveSessionUser({ sub: user.id, sv: 1, sid: "this-browser" })).toBeNull();
  });

  it("is not fooled by another member signing out a session of the same name", async () => {
    const [a, b] = [await createTestUser(), await createTestUser()];
    await endSession(a.id, "shared-name");
    expect(await liveSessionUser({ sub: b.id, sv: 0, sid: "shared-name" })).not.toBeNull();
  });
});

describe("signing out", () => {
  it("ends that session and leaves the member's other sessions signed in", async () => {
    const user = await createTestUser();
    signedInAs(user.id, "this-browser");

    await logout();

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(await liveSessionUser({ sub: user.id, sv: 0, sid: "this-browser" })).toBeNull();
    expect(await liveSessionUser({ sub: user.id, sv: 0, sid: "the-phone" })).not.toBeNull();
    // A session from before the upgrade is not touched either.
    expect(await liveSessionUser({ sub: user.id, sv: 0 })).not.toBeNull();
  });

  it("ends a session from before sessions had an id by signing the member out everywhere", async () => {
    const user = await createTestUser();
    signedInAs(user.id);

    await logout();

    expect(await liveSessionUser({ sub: user.id, sv: 0 })).toBeNull();
    expect(await liveSessionUser({ sub: user.id, sv: 0, sid: "the-phone" })).toBeNull();
    expect(await db.prisma.revokedSession.count()).toBe(0);
  });

  it("can be asked twice for the same session", async () => {
    const user = await createTestUser();
    signedInAs(user.id, "this-browser");

    await logout();
    await logout();

    expect(await db.prisma.revokedSession.count()).toBe(1);
    expect(signOut).toHaveBeenCalledTimes(2);
  });

  it("still clears the cookie when nobody is signed in, and records nothing", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);

    await logout();

    expect(signOut).toHaveBeenCalledTimes(1);
    expect(await db.prisma.revokedSession.count()).toBe(0);
  });

  it("fails, and leaves the member signed in, when the session can't be ended", async () => {
    const user = await createTestUser();
    signedInAs(user.id, "this-browser");
    const upsert = vi.spyOn(db.prisma.revokedSession, "upsert").mockRejectedValueOnce(new Error("database is locked"));

    await expect(logout()).rejects.toThrow("database is locked");

    expect(signOut).not.toHaveBeenCalled();
    expect(await liveSessionUser({ sub: user.id, sv: 0, sid: "this-browser" })).not.toBeNull();
    upsert.mockRestore();
  });

  it("ends the session a token names, and does nothing without one", async () => {
    const user = await createTestUser();
    await endSessionOfToken(null);
    await endSessionOfToken({ sid: "nobody's" });
    expect(await db.prisma.revokedSession.count()).toBe(0);

    await endSessionOfToken({ sub: user.id, sv: 0, sid: "this-browser" });
    expect(await liveSessionUser({ sub: user.id, sv: 0, sid: "this-browser" })).toBeNull();
    expect(await liveSessionUser({ sub: user.id, sv: 0, sid: "the-phone" })).not.toBeNull();
  });

  it("lets a token from before sessions had an id sign the member out everywhere once, and never after it is dead", async () => {
    const user = await createTestUser();
    const version = async () => (await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).sessionVersion;

    await endSessionOfToken({ sub: user.id, sv: 0 });
    expect(await version()).toBe(1);
    // The same token again, as logout() then signOut() present it, or a copy replayed later.
    await endSessionOfToken({ sub: user.id, sv: 0 });
    await endSessionOfToken({ sub: user.id });
    expect(await version()).toBe(1);
  });

  // #1023: deleting your own account removes the row and then signs out, and
  // a member an admin removed can still press Sign out.
  it("has nothing to end, and nothing to fail on, once the account is gone", async () => {
    const user = await createTestUser();
    await db.prisma.user.delete({ where: { id: user.id } });

    await expect(endSessionOfToken({ sub: user.id, sv: 0, sid: "this-browser" })).resolves.toBeUndefined();
    await expect(endSessionOfToken({ sub: user.id, sv: 0 })).resolves.toBeUndefined();
    await expect(endSession(user.id, "this-browser")).resolves.toBeUndefined();
    expect(await db.prisma.revokedSession.count()).toBe(0);
  });

  it("fails without clearing the cookie when the session can't be read", async () => {
    vi.mocked(auth).mockRejectedValue(new Error("database is locked"));
    await expect(logout()).rejects.toThrow("database is locked");
    expect(signOut).not.toHaveBeenCalled();
  });

  it("forgets a member's signed-out sessions when the account is deleted", async () => {
    const user = await createTestUser();
    await endSession(user.id, "this-browser");
    await db.prisma.user.delete({ where: { id: user.id } });
    expect(await db.prisma.revokedSession.count()).toBe(0);
  });
});
