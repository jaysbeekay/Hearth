// Anyone can request a password reset without signing in, so a flood of
// requests must not write unbounded Security-log rows and push real sign-in
// failures off the 100-row Settings > Security list. Uses the real limiter.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { headers } from "next/headers";
import { setupTestDb } from "../helpers/testDb";
import { requestPasswordReset } from "@/lib/actions/auth";
import { RATE_LIMITS, resetRateLimit } from "@/lib/rateLimit";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {}, CredentialsSignin: class CredentialsSignin extends Error {} }));
vi.mock("@/lib/notifications/email", () => ({ sendPasswordResetEmail: vi.fn(), sendInvitationEmail: vi.fn() }));

const db = setupTestDb();

function from(address: string) {
  vi.mocked(headers).mockResolvedValue(new Headers({ "x-forwarded-for": address }) as never);
}

function form(email: string) {
  const data = new FormData();
  data.set("email", email);
  return data;
}

const resetRows = () => db.prisma.securityEventLog.findMany({ where: { type: "PASSWORD_RESET_REQUESTED" } });

// Models a deployment behind a reverse proxy, where per-address keys apply (#708).
beforeEach(() => {
  vi.stubEnv("TRUST_PROXY", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(async () => {
  await db.prisma.securityEventLog.deleteMany();
  resetRateLimit("passwordResetLog", "all");
});

describe("password reset logging volume", () => {
  it("logs one throttle row per address, not one per refused request", async () => {
    resetRateLimit("passwordReset", "203.0.113.9");
    from("203.0.113.9");
    for (let i = 0; i < 20; i++) await requestPasswordReset(null, form(`nobody${i}@example.com`));

    const rows = await resetRows();
    expect(rows).toHaveLength(RATE_LIMITS.passwordReset.limit + 1);
    expect(rows.filter((r) => r.detail?.startsWith("Throttled"))).toHaveLength(1);
  });

  // #708 review: behind a proxy the address cap alone let a client rotating
  // addresses send any number of resets to one inbox.
  it("caps one email's requests however the address changes", async () => {
    resetRateLimit("passwordReset", "email:inbox@example.com");
    for (let i = 0; i < RATE_LIMITS.passwordReset.limit + 3; i++) {
      from(`192.0.2.${i}`);
      await requestPasswordReset(null, form("inbox@example.com"));
    }
    const rows = (await resetRows()).filter((r) => r.email === "inbox@example.com");
    expect(rows).toHaveLength(RATE_LIMITS.passwordReset.limit + 1);
    expect(rows.filter((r) => r.detail?.startsWith("Throttled: this email"))).toHaveLength(1);
  });

  it("caps rows across rotating addresses and keeps earlier sign-in failures in view", async () => {
    await db.prisma.securityEventLog.create({ data: { type: "LOGIN_FAILED", email: "victim@example.com" } });
    for (let i = 0; i < 150; i++) {
      from(`198.51.100.${i}`);
      await requestPasswordReset(null, form(`nobody${i}@example.com`));
    }

    const rows = await resetRows();
    expect(rows).toHaveLength(RATE_LIMITS.passwordResetLog.limit);
    expect(rows.some((r) => r.detail?.includes("logging them is paused"))).toBe(true);
    const page = await db.prisma.securityEventLog.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
    expect(page.some((r) => r.type === "LOGIN_FAILED")).toBe(true);
  });
});

// #708 decision: without TRUST_PROXY every client shares one address, so the
// reset cap is per email there; a per-address cap would let anyone use up
// every member's resets.
describe("password reset limits without a trusted proxy", () => {
  beforeEach(() => {
    vi.stubEnv("TRUST_PROXY", "");
    vi.mocked(headers).mockResolvedValue(new Headers() as never);
  });

  it("caps requests per email, so one email's flood leaves another's reset alone", async () => {
    resetRateLimit("passwordReset", "email:flooded@example.com");
    resetRateLimit("passwordReset", "email:member@example.com");
    for (let i = 0; i < RATE_LIMITS.passwordReset.limit + 3; i++) {
      await requestPasswordReset(null, form("flooded@example.com"));
    }
    await requestPasswordReset(null, form("member@example.com"));

    const rows = await resetRows();
    const flooded = rows.filter((r) => r.email === "flooded@example.com");
    expect(flooded).toHaveLength(RATE_LIMITS.passwordReset.limit + 1);
    expect(flooded.filter((r) => r.detail?.startsWith("Throttled: this email"))).toHaveLength(1);
    expect(rows.filter((r) => r.email === "member@example.com")).toHaveLength(1);
  });
});
