// #939 — src/lib/auth.ts itself: the marker is read from the database on
// every session read, and auth() gives no session while it is set, so every
// page, action and API route that asks auth() treats the member as signed
// out. NextAuth is replaced by a stand-in that runs the app's own callbacks.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { prisma } from "@/lib/prisma";

type Token = Record<string, unknown>;
type Callbacks = {
  jwt: (args: { token: Token; user?: { id: string; role?: string } }) => Promise<Token | null>;
  session: (args: { session: { user: Token }; token: Token }) => { user: Token };
};

// The token a browser holds, as NextAuth would keep it in the cookie, and
// the callbacks src/lib/auth.ts handed to NextAuth.
const fake = vi.hoisted(() => ({
  token: null as Record<string, unknown> | null,
  callbacks: null as unknown,
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next-auth", async () => ({
  ...(await import("@auth/core/errors")),
  default: (config: { callbacks: Callbacks }) => {
    fake.callbacks = config.callbacks;
    return {
      handlers: {},
      signIn: vi.fn(),
      signOut: vi.fn(),
      auth: async () => {
        if (!fake.token) return null;
        fake.token = await config.callbacks.jwt({ token: fake.token });
        return fake.token ? config.callbacks.session({ session: { user: {} }, token: fake.token }) : null;
      },
    };
  },
}));

setupTestDb();

const { auth, authIncludingPasswordChangeDue } = await import("@/lib/auth");
const { POST: sync } = await import("@/app/api/sync/route");

async function signedInMember(role: "MEMBER" | "READONLY", mustChangePassword: boolean) {
  const user = await createTestUser({ role });
  await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword } });
  fake.token = await (fake.callbacks as Callbacks).jwt({ token: { sub: user.id }, user: { id: user.id, role } });
  return user;
}

const syncRequest = () =>
  new NextRequest("http://localhost:3000/api/sync", { method: "POST", body: new FormData() });

beforeEach(() => {
  fake.token = null;
});

describe("auth() while a temporary password is still in use (#939)", () => {
  it("gives a marked MEMBER and READONLY no session, except for the change-password step", async () => {
    for (const role of ["MEMBER", "READONLY"] as const) {
      const user = await signedInMember(role, true);
      expect(await auth(), role).toBeNull();
      expect((await authIncludingPasswordChangeDue())?.user, role).toMatchObject({
        id: user.id,
        role,
        mustChangePassword: true,
      });
    }
  });

  it("leaves a member with their own password alone", async () => {
    const user = await signedInMember("MEMBER", false);
    const session = await auth();
    expect(session?.user).toMatchObject({ id: user.id, role: "MEMBER" });
    expect(session?.user.mustChangePassword).toBeUndefined();
  });

  it("gives nobody a session when signed out", async () => {
    expect(await auth()).toBeNull();
    expect(await authIncludingPasswordChangeDue()).toBeNull();
  });

  it("reads the marker from the database, not the token it was minted with", async () => {
    const user = await signedInMember("MEMBER", false);
    await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: true } });
    expect(await auth()).toBeNull();

    await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: false } });
    expect((await auth())?.user.id).toBe(user.id);
  });

  it("refuses sync for a marked member and lets an unmarked one through to its checks", async () => {
    await signedInMember("MEMBER", true);
    const refused = await sync(syncRequest());
    expect(refused.status).toBe(401);

    await signedInMember("MEMBER", false);
    expect((await sync(syncRequest())).status).not.toBe(401);
  });
});
