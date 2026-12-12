import bcrypt from "bcryptjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import { ORIGIN } from "../helpers/softAuthenticator";
import { __clearAllRateLimits, checkRateLimit, RATE_LIMITS, recordFailedAttempt } from "@/lib/rateLimit";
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

// Models a deployment behind a reverse proxy, where per-address keys apply (#708).
beforeEach(() => {
  vi.stubEnv("TRUST_PROXY", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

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
      const res = await options(body);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Enter your password to add a passkey.");
    }
    expect(await db.prisma.passkeyChallenge.count()).toBe(0);
  });

  it("refuses a wrong password and logs it", async () => {
    const res = await options({ password: "wrong" });
    expect(res.status).toBe(403);
    expect(await db.prisma.passkeyChallenge.count()).toBe(0);
    const events = await db.prisma.securityEventLog.findMany({ where: { userId } });
    expect(events.map((e) => [e.type, e.detail])).toEqual([
      ["LOGIN_FAILED", "Wrong password when trying to add a passkey"],
    ]);
  });

  // #708 review: signed-out requests used to spend the challenge bucket
  // passkey sign-in shares before the session check refused them.
  it("doesn't spend the challenge limit on signed-out requests", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    for (let i = 0; i < RATE_LIMITS.passkeyChallengeShared.limit + 1; i++) {
      expect((await options({ password: PASSWORD })).status).toBe(401);
    }
    expect(checkRateLimit("passkeyChallengeShared", "unknown").remaining).toBe(RATE_LIMITS.passkeyChallengeShared.limit);
  });

  it("refuses a password that is too long, without comparing it", async () => {
    expect((await options({ password: "x".repeat(1025) })).status).toBe(400);
    expect(await db.prisma.securityEventLog.count()).toBe(0);
  });

  // #708 review: a stranger using up the sign-in limits mustn't stop the
  // signed-in member from adding a passkey; re-confirmation has its own.
  it("isn't blocked by the sign-in limits, which strangers can use up", async () => {
    const { email } = await db.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    for (let i = 0; i < RATE_LIMITS.loginAccount.limit; i++) recordFailedAttempt("loginAccount", email);
    for (let i = 0; i < RATE_LIMITS.login.limit; i++) recordFailedAttempt("login", `${email}|203.0.113.5`);
    expect((await options({ password: PASSWORD })).status).toBe(200);
  });

  it("is limited per member, so changing address doesn't buy more guesses", async () => {
    for (let i = 0; i < RATE_LIMITS.reauth.limit; i++) recordFailedAttempt("reauth", userId);
    expect((await options({ password: PASSWORD })).status).toBe(429);
  });

  it("tells an invited member who never set a password to set one, without counting it", async () => {
    await db.prisma.passwordResetToken.create({
      data: { tokenHash: "invite-hash", userId, purpose: "INVITE", expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await options({ password: "a guess" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toMatch(/haven't set a password yet/);
    expect(await db.prisma.securityEventLog.count()).toBe(0);
  });

  it("checks the password normally once the invitation was used", async () => {
    await db.prisma.passwordResetToken.create({
      data: { tokenHash: "used-invite", userId, purpose: "INVITE", expiresAt: new Date(), usedAt: new Date() },
    });
    expect((await options({ password: PASSWORD })).status).toBe(200);
  });

  it("throttles repeated wrong passwords, even when the right one follows", async () => {
    for (let i = 0; i < RATE_LIMITS.reauth.limit; i++) {
      expect((await options({ password: "wrong" })).status).toBe(403);
    }
    const res = await options({ password: PASSWORD });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toMatch(/^\d+$/);
    expect(await db.prisma.passkeyChallenge.count()).toBe(0);
  });

  it("holds against a burst of concurrent wrong passwords", async () => {
    const statuses = await Promise.all(
      Array.from({ length: RATE_LIMITS.login.limit * 2 }, async () => (await options({ password: "wrong" })).status),
    );
    expect(statuses.filter((s) => s === 403)).toHaveLength(RATE_LIMITS.login.limit);
    expect(statuses.filter((s) => s === 429)).toHaveLength(RATE_LIMITS.login.limit);
  });

  it("clears the counter after the right password", async () => {
    for (let i = 0; i < RATE_LIMITS.login.limit - 1; i++) await options({ password: "wrong" });
    expect((await options({ password: PASSWORD })).status).toBe(200);
    for (let i = 0; i < RATE_LIMITS.login.limit - 1; i++) await options({ password: "wrong" });
    expect((await options({ password: PASSWORD })).status).toBe(200);
  });

  it("still refuses a signed-out caller", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    expect((await options({ password: PASSWORD })).status).toBe(401);
  });
});
