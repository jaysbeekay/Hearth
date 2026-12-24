import bcrypt from "bcryptjs";
import * as OTPAuth from "otpauth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import { __clearAllRateLimits, RATE_LIMITS, recordFailedAttempt } from "@/lib/rateLimit";
import { auth } from "@/lib/auth";
import { encryptSecret } from "@/lib/crypto";

// #708 — turning two-factor on or off, or changing the password, asks for
// the account password and counts wrong ones against the login throttle.
vi.hoisted(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ "x-forwarded-for": "203.0.113.5" })),
}));
// changePassword and logout read the session with authIncludingPasswordChangeDue (#939).
vi.mock("@/lib/auth", () => {
  const auth = vi.fn();
  return { auth, authIncludingPasswordChangeDue: auth, signIn: vi.fn(), signOut: vi.fn() };
});
vi.mock("next-auth", () => ({
  AuthError: class AuthError extends Error {},
  CredentialsSignin: class CredentialsSignin extends Error {},
}));
const { POST } = await import("@/app/api/totp/verify-setup/route");
const { changePassword, disableTotp } = await import("@/lib/actions/auth");

const db = setupTestDb();
const PASSWORD = "the-members-password-1";
const SECRET = new OTPAuth.Secret({ size: 20 }).base32;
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

const currentCode = () => new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(SECRET) }).generate();

const verifySetup = (body: unknown) =>
  POST(
    new Request("http://localhost/api/totp/verify-setup", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.5" },
      body: JSON.stringify(body),
    }) as never,
  );

const form = (entries: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
};

const totpEnabled = async () =>
  (await db.prisma.user.findUniqueOrThrow({ where: { id: userId } })).totpEnabled;

const lockOut = () => {
  for (let i = 0; i < RATE_LIMITS.reauth.limit; i++) recordFailedAttempt("reauth", userId);
};

describe("turning on two-factor (#708)", () => {
  it("turns it on with a valid code and the right password", async () => {
    const res = await verifySetup({ secret: SECRET, code: currentCode(), password: PASSWORD });
    expect(res.status).toBe(200);
    expect((await res.json()).recoveryCodes).toHaveLength(8);
    expect(await totpEnabled()).toBe(true);
  });

  it("refuses without a password", async () => {
    for (const password of [undefined, "", 42]) {
      const res = await verifySetup({ secret: SECRET, code: currentCode(), password });
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Enter your password to turn on two-factor authentication.");
    }
    expect(await totpEnabled()).toBe(false);
  });

  it("refuses a wrong password and logs it", async () => {
    const res = await verifySetup({ secret: SECRET, code: currentCode(), password: "wrong" });
    expect(res.status).toBe(403);
    expect(await totpEnabled()).toBe(false);
    const events = await db.prisma.securityEventLog.findMany({ where: { userId } });
    expect(events.map((e) => [e.type, e.detail])).toEqual([
      ["LOGIN_FAILED", "Wrong password when trying to turn on two-factor authentication"],
    ]);
  });

  it("refuses once the re-confirmation throttle is reached, even with the right password", async () => {
    lockOut();
    const res = await verifySetup({ secret: SECRET, code: currentCode(), password: PASSWORD });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toEqual(expect.any(String));
    expect(await totpEnabled()).toBe(false);
  });

  it("won't replace the secret of an authenticator that is already on", async () => {
    const original = encryptSecret("JBSWY3DPEHPK3PXP");
    await db.prisma.user.update({
      where: { id: userId },
      data: { totpEnabled: true, totpSecret: original },
    });
    const res = await verifySetup({ secret: SECRET, code: currentCode(), password: PASSWORD });
    expect(res.status).toBe(409);
    expect((await db.prisma.user.findUniqueOrThrow({ where: { id: userId } })).totpSecret).toBe(original);
  });

  it("refuses a signed-out request", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await verifySetup({ secret: SECRET, code: currentCode(), password: PASSWORD });
    expect(res.status).toBe(401);
    expect(await totpEnabled()).toBe(false);
  });

  it("refuses a malformed body", async () => {
    for (const body of [null, "text", { secret: SECRET, password: PASSWORD }, { code: "123456", password: PASSWORD }]) {
      const res = await verifySetup(body);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe("Missing secret or code.");
    }
  });

  it("turns it on only once when two requests race", async () => {
    const results = await Promise.all([
      verifySetup({ secret: SECRET, code: currentCode(), password: PASSWORD }),
      verifySetup({ secret: SECRET, code: currentCode(), password: PASSWORD }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("refuses a wrong code without checking the password", async () => {
    const res = await verifySetup({ secret: SECRET, code: "000000", password: "wrong" });
    expect(res.status).toBe(400);
    expect(await db.prisma.securityEventLog.count()).toBe(0);
  });
});

describe("turning on two-factor with both #708 checks", () => {
  // The password check (part 1) and the used-step record (part 2) meet in
  // verify-setup; dropping either line on a merge fails this.
  const NOW = new Date("2026-12-12T10:00:10Z");
  const stored = () =>
    db.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { totpEnabled: true, totpSecret: true, totpLastUsedStep: true },
    });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    return () => vi.useRealTimers();
  });

  it("stores nothing for a wrong password", async () => {
    const res = await verifySetup({ secret: SECRET, code: currentCode(), password: "wrong" });
    expect(res.status).toBe(403);
    expect(await stored()).toEqual({ totpEnabled: false, totpSecret: null, totpLastUsedStep: null });
  });

  it("records the code's step as used for the right password", async () => {
    const res = await verifySetup({ secret: SECRET, code: currentCode(), password: PASSWORD });
    expect(res.status).toBe(200);
    const after = await stored();
    expect(after.totpEnabled).toBe(true);
    expect(after.totpLastUsedStep).toBe(Math.floor(NOW.getTime() / 30_000));
  });
});

describe("turning off two-factor (#708)", () => {
  beforeEach(async () => {
    await db.prisma.user.update({
      where: { id: userId },
      data: { totpEnabled: true, totpSecret: encryptSecret(SECRET) },
    });
  });

  it("turns it off with the right password", async () => {
    expect(await disableTotp(null, form({ password: PASSWORD }))).toEqual({
      success: "Two-factor authentication disabled.",
    });
    expect(await totpEnabled()).toBe(false);
  });

  it("counts wrong passwords against the login throttle", async () => {
    for (let i = 0; i < RATE_LIMITS.login.limit; i++) {
      expect(await disableTotp(null, form({ password: "wrong" }))).toEqual({ error: "Incorrect password." });
    }
    expect(await disableTotp(null, form({ password: PASSWORD }))).toEqual({
      error: "Too many attempts. Try again later.",
    });
    expect(await totpEnabled()).toBe(true);
  });
});

describe("changing the password (#708)", () => {
  const change = (currentPassword: string) =>
    changePassword(null, form({ currentPassword, newPassword: "a-brand-new-password-2" }));

  it("keeps its own message for a wrong current password", async () => {
    expect(await change("wrong")).toEqual({ error: "Current password is incorrect." });
  });

  it("counts wrong passwords against the login throttle", async () => {
    for (let i = 0; i < RATE_LIMITS.login.limit; i++) await change("wrong");
    expect(await change(PASSWORD)).toEqual({ error: "Too many attempts. Try again later." });
    const user = await db.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(await bcrypt.compare(PASSWORD, user.passwordHash)).toBe(true);
  });
});

describe("a member who never set a password (#708)", () => {
  const MESSAGE = (action: string) =>
    `You haven't set a password yet. Set one with your invitation link or Forgot password, then ${action}.`;

  beforeEach(async () => {
    await db.prisma.passwordResetToken.create({
      data: { userId, purpose: "INVITE", tokenHash: "unused-invite", expiresAt: new Date(Date.now() + 86_400_000) },
    });
  });

  it("is told to set one first, and nothing is counted", async () => {
    const res = await verifySetup({ secret: SECRET, code: currentCode(), password: "guess" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(MESSAGE("turn on two-factor authentication"));
    expect(await changePassword(null, form({ currentPassword: "guess", newPassword: "a-brand-new-password-2" }))).toEqual({
      error: MESSAGE("change your password"),
    });
    expect(await disableTotp(null, form({ password: "guess" }))).toEqual({
      error: MESSAGE("turn off two-factor authentication"),
    });
    expect(await db.prisma.securityEventLog.count({ where: { type: "LOGIN_FAILED" } })).toBe(0);
  });
});
