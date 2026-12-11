import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import { ORIGIN } from "../helpers/softAuthenticator";
import { __clearAllRateLimits, RATE_LIMITS } from "@/lib/rateLimit";
import { auth } from "@/lib/auth";

// #703 — a passkey signs in on its own, so adding one needs the
// account password again, not just a session.
process.env.APP_URL = ORIGIN;
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ "x-forwarded-for": "203.0.113.5" })),
}));
const { POST } = await import("@/app/api/auth/passkey/register/options/route");

const db = setupTestDb();
const PASSWORD = "the-members-password-1";
let userId: string;

beforeEach(async () => {
  __clearAllRateLimits();
  const user = await createTestUser();
  userId = user.id;
  await db.prisma.user.update({
    where: { id: userId },
    data: { passwordHash: await bcrypt.hash(PASSWORD, 4) },
  });
  vi.mocked(auth).mockResolvedValue({ user: { id: userId }, expires: "" } as never);
});

const options = (body: unknown) =>
  POST(
    new Request(`${ORIGIN}/api/auth/passkey/register/options`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );

describe("passkey registration options (#703)", () => {
  it("issues a challenge with the right password", async () => {
    const res = await options({ password: PASSWORD });
    expect(res.status).toBe(200);
    expect((await res.json()).challenge).toEqual(expect.any(String));
    expect(await db.prisma.passkeyChallenge.count({ where: { userId } })).toBe(1);
  });

  it("refuses without a password, and issues no challenge", async () => {
    for (const body of [undefined, {}, { password: "" }, { password: 42 }]) {
      expect((await options(body)).status).toBe(400);
    }
    expect(await db.prisma.passkeyChallenge.count()).toBe(0);
  });

  it("refuses a wrong password and logs it", async () => {
    const res = await options({ password: "wrong" });
    expect(res.status).toBe(403);
    expect(await db.prisma.passkeyChallenge.count()).toBe(0);
    const events = await db.prisma.securityEventLog.findMany({ where: { userId } });
    expect(events.map((e) => e.type)).toEqual(["LOGIN_FAILED"]);
  });

  it("throttles repeated wrong passwords, even when the right one follows", async () => {
    for (let i = 0; i < RATE_LIMITS.login.limit; i++) {
      expect((await options({ password: "wrong" })).status).toBe(403);
    }
    const res = await options({ password: PASSWORD });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toMatch(/^\d+$/);
    expect(await db.prisma.passkeyChallenge.count()).toBe(0);
  });

  it("still refuses a signed-out caller", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    expect((await options({ password: PASSWORD })).status).toBe(401);
  });
});
