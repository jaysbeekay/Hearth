// #939 — the session's mustChangePassword claim comes from the database at
// sign-in and is re-read on every request (src/lib/auth.ts), and src/proxy.ts
// lets a flagged session reach only the change-password page.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextAuthConfig } from "next-auth";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { isAllowedWhilePasswordMustChange } from "@/lib/auth.config";

// next-auth's index imports next/server, which doesn't resolve under vitest.
// The config auth.ts hands to NextAuth() is kept, to call its jwt callback.
const captured = vi.hoisted(() => ({ config: null as NextAuthConfig | null }));
vi.mock("next-auth", async () => ({
  ...(await import("@auth/core/errors")),
  default: (config: NextAuthConfig) => {
    captured.config = config;
    return { handlers: {}, auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() };
  },
}));
vi.mock("next-auth/providers/credentials", () => ({ default: (options: object) => options }));
vi.mock("next-auth/providers/github", () => ({ default: (options: object) => options }));

const db = setupTestDb();

async function jwt() {
  await import("@/lib/auth");
  const callback = captured.config!.callbacks!.jwt!;
  return (params: { token: Record<string, unknown>; user?: { id: string; role?: "MEMBER" } }) =>
    callback(params as Parameters<typeof callback>[0]);
}

let userId: string;
beforeEach(async () => {
  userId = (await createTestUser()).id;
});

describe("the jwt callback", () => {
  it("stamps the flag at sign-in and drops it once the password is replaced", async () => {
    await db.prisma.user.update({ where: { id: userId }, data: { mustChangePassword: true } });
    const callback = await jwt();

    const token = await callback({ token: { sub: userId }, user: { id: userId, role: "MEMBER" } });
    expect(token).toMatchObject({ mustChangePassword: true });

    await db.prisma.user.update({ where: { id: userId }, data: { mustChangePassword: false } });
    expect(await callback({ token: { ...token } })).toMatchObject({ mustChangePassword: false });
  });
});

describe("isAllowedWhilePasswordMustChange", () => {
  it.each(["/change-password", "/login", "/api/auth/signout", "/api/health"])("allows %s", (path) => {
    expect(isAllowedWhilePasswordMustChange(path)).toBe(true);
  });

  it.each(["/dashboard", "/contracts", "/settings/users", "/api/search", "/api/sync", "/api/documents/x", "/change-passwordx", "/"])(
    "refuses %s",
    (path) => {
      expect(isAllowedWhilePasswordMustChange(path)).toBe(false);
    },
  );
});
