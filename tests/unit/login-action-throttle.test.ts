import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CredentialsSignin } from "@auth/core/errors";
import { setupTestDb } from "../helpers/testDb";
import { __clearAllRateLimits, checkRateLimit, RATE_LIMITS, recordFailedAttempt } from "@/lib/rateLimit";
import { signIn } from "@/lib/auth";

// #702 — the login form's server action. authorizeCredentials() now does the
// counting and logging; the action only maps its errors to form messages and
// pre-checks the same counter to show how long to wait.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ "x-forwarded-for": "203.0.113.20", host: "localhost:3000" })),
}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
vi.mock("next-auth", async () => import("@auth/core/errors"));

const { login, setupAdmin } = await import("@/lib/actions/auth");
const { InvalidTotpSignin, ThrottledSignin, TotpRequiredSignin } = await import("@/lib/credentialsAuth");

const db = setupTestDb();
const EMAIL = "member@example.test";
const KEY = `${EMAIL}|203.0.113.20`;

function form(totpCode = "") {
  const fd = new FormData();
  fd.set("email", EMAIL);
  fd.set("password", "whatever-password");
  if (totpCode) fd.set("totpCode", totpCode);
  return fd;
}

// Models a deployment behind a reverse proxy, where per-address keys apply (#708).
beforeEach(() => {
  vi.stubEnv("TRUST_PROXY", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(() => {
  __clearAllRateLimits();
  vi.mocked(signIn).mockReset();
});

describe("login action (#702)", () => {
  it("maps a wrong password to the generic message without counting it itself", async () => {
    vi.mocked(signIn).mockRejectedValueOnce(new CredentialsSignin());
    expect(await login(null, form())).toEqual({ error: "Invalid email or password." });
    expect(checkRateLimit("login", KEY).remaining).toBe(RATE_LIMITS.login.limit);
  });

  it("asks for the second factor", async () => {
    vi.mocked(signIn).mockRejectedValueOnce(new TotpRequiredSignin());
    expect(await login(null, form())).toEqual({ totpRequired: true });
  });

  it("keeps the code field open on a wrong code", async () => {
    vi.mocked(signIn).mockRejectedValueOnce(new InvalidTotpSignin());
    expect(await login(null, form("000000"))).toEqual({
      totpRequired: true,
      error: "Invalid code. Check your authenticator app or use a recovery code.",
    });
  });

  it("reports a throttle raised inside the provider", async () => {
    vi.mocked(signIn).mockRejectedValueOnce(new ThrottledSignin());
    expect(await login(null, form("123456"))).toEqual({
      error: "Too many attempts. Try again later.",
      totpRequired: true,
    });
  });

  it("refuses before signing in once the counter is spent, and logs it", async () => {
    for (let i = 0; i < RATE_LIMITS.login.limit; i++) recordFailedAttempt("login", KEY);
    const result = await login(null, form());
    expect(result?.error).toMatch(/^Too many attempts\. Try again in \d+ minutes?\.$/);
    expect(signIn).not.toHaveBeenCalled();
    const events = await db.prisma.securityEventLog.findMany({ select: { type: true } });
    expect(events.map((e) => e.type)).toEqual(["LOGIN_THROTTLED"]);
  });

  it("rethrows anything that isn't a credentials failure (the success redirect)", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    vi.mocked(signIn).mockRejectedValueOnce(redirect);
    await expect(login(null, form())).rejects.toBe(redirect);
  });
});

describe("setupAdmin (#702)", () => {
  it("finishes setup with a sign-in prompt if the sign-in is refused", async () => {
    vi.mocked(signIn).mockRejectedValueOnce(new ThrottledSignin());
    const fd = new FormData();
    fd.set("name", "Admin");
    fd.set("email", "admin@example.test");
    fd.set("password", "a-long-enough-password-1");
    fd.set("currency", "AUD");
    expect(await setupAdmin(null, fd)).toEqual({ success: "Setup is complete. Sign in with your new account." });
    expect(await db.prisma.user.count()).toBe(1);
  });
});
