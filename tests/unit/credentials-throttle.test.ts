import bcrypt from "bcryptjs";
import * as OTPAuth from "otpauth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb } from "../helpers/testDb";
import { __clearAllRateLimits, RATE_LIMITS } from "@/lib/rateLimit";

// next-auth's index imports next/server, which doesn't resolve under vitest;
// it re-exports CredentialsSignin from @auth/core, so use that directly.
vi.mock("next-auth", async () => import("@auth/core/errors"));
// TOTP secrets are stored encrypted.
process.env.ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");

import { Auth, type AuthConfig } from "@auth/core";
import Credentials from "@auth/core/providers/credentials";
import { authorizeCredentials, credentialsProviderOptions } from "@/lib/credentialsAuth";
import { confirmCurrentPassword } from "@/lib/confirmPassword";
import { encryptSecret } from "@/lib/crypto";
import { hashRecoveryCodes } from "@/lib/totp";

// #702 — the sign-in throttle has to hold on every route into the
// credentials provider, not just the login form's server action. These post
// straight to Auth.js's credentials callback route, as a client calling it
// directly would, through the same provider options src/lib/auth.ts uses.
const config: AuthConfig = {
  secret: "test-secret-for-credentials-throttle-0123456789",
  trustHost: true,
  basePath: "/api/auth",
  session: { strategy: "jwt" },
  providers: [
    Credentials(credentialsProviderOptions),
  ],
};
const handle = (request: Request) => Auth(request, config);

const db = setupTestDb();
const BASE = "http://localhost:3000";
const EMAIL = "throttle@example.test";
const PASSWORD = "correct horse battery staple";

// Models a deployment behind a reverse proxy, where per-address keys apply (#708).
beforeEach(() => {
  vi.stubEnv("TRUST_PROXY", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

beforeEach(async () => {
  __clearAllRateLimits();
  await db.prisma.user.create({
    data: { name: "Throttle", email: EMAIL, passwordHash: await bcrypt.hash(PASSWORD, 4), role: "MEMBER" },
  });
});

async function csrf(): Promise<{ token: string; cookie: string }> {
  const res = await handle(new Request(`${BASE}/api/auth/csrf`));
  const { csrfToken } = (await res.json()) as { csrfToken: string };
  const cookie = res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return { token: csrfToken, cookie };
}

/** Posts straight to the credentials callback. */
async function callbackPost(password: string): Promise<Response> {
  const { token, cookie } = await csrf();
  return handle(
    new Request(`${BASE}/api/auth/callback/credentials`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        cookie,
        "x-forwarded-for": "203.0.113.9",
      },
      body: new URLSearchParams({ email: EMAIL, password, csrfToken: token, callbackUrl: BASE }),
    }),
  );
}

/** True when a direct callback post signed in. */
async function callbackSignIn(password: string): Promise<boolean> {
  const res = await callbackPost(password);
  return res.headers.getSetCookie().some((c) => c.includes("session-token="));
}

describe("credentials callback throttle (#702)", () => {
  it("signs in with the right password", async () => {
    expect(await callbackSignIn(PASSWORD)).toBe(true);
  });

  it("refuses even the right password once the limit is spent", async () => {
    for (let i = 0; i < RATE_LIMITS.login.limit; i++) {
      expect(await callbackSignIn("wrong")).toBe(false);
    }
    const res = await callbackPost(PASSWORD);
    expect(res.headers.getSetCookie().some((c) => c.includes("session-token="))).toBe(false);
    expect(res.headers.get("location")).toContain("code=throttled");
  });

  it("holds against a burst of concurrent guesses", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: RATE_LIMITS.login.limit * 2 }, () =>
        authorizeCredentials(
          { email: EMAIL, password: "wrong" },
          new Headers({ "x-forwarded-for": "203.0.113.9" }),
        ),
      ),
    );
    const compared = results.filter((r) => r.status === "fulfilled").length;
    const throttled = results.filter(
      (r) => r.status === "rejected" && (r.reason as { code?: string }).code === "throttled",
    ).length;
    expect(compared).toBe(RATE_LIMITS.login.limit);
    expect(throttled).toBe(RATE_LIMITS.login.limit);
  });

  it("clears the counter after a successful sign-in", async () => {
    for (let i = 0; i < RATE_LIMITS.login.limit - 1; i++) await callbackSignIn("wrong");
    expect(await callbackSignIn(PASSWORD)).toBe(true);
    for (let i = 0; i < RATE_LIMITS.login.limit - 1; i++) await callbackSignIn("wrong");
    expect(await callbackSignIn(PASSWORD)).toBe(true);
  });

  it("logs failed and throttled attempts to the Security log", async () => {
    for (let i = 0; i <= RATE_LIMITS.login.limit; i++) await callbackSignIn("wrong");
    const types = (await db.prisma.securityEventLog.findMany({ select: { type: true } })).map((e) => e.type);
    expect(types.filter((t) => t === "LOGIN_FAILED")).toHaveLength(RATE_LIMITS.login.limit);
    expect(types).toContain("LOGIN_THROTTLED");
  });
});

describe("authorizeCredentials TOTP throttle (#702)", () => {
  const SECRET = "JBSWY3DPEHPK3PXP";
  const headers = new Headers({ "x-forwarded-for": "203.0.113.9" });
  const attempt = (totpCode: string) =>
    authorizeCredentials({ email: EMAIL, password: PASSWORD, totpCode }, headers);
  const currentCode = () =>
    new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(SECRET) }).generate();

  beforeEach(async () => {
    await db.prisma.user.update({
      where: { email: EMAIL },
      data: { totpEnabled: true, totpSecret: encryptSecret(SECRET) },
    });
  });

  it("asks for the code, then signs in with the right one", async () => {
    await expect(attempt("")).rejects.toMatchObject({ code: "totp_required" });
    await expect(attempt(currentCode())).resolves.toMatchObject({ email: EMAIL });
  });

  it("refuses even the right code once the TOTP limit is spent", async () => {
    for (let i = 0; i < RATE_LIMITS.totp.limit; i++) {
      await expect(attempt("000000")).rejects.toMatchObject({ code: "invalid_totp" });
    }
    await expect(attempt(currentCode())).rejects.toMatchObject({ code: "throttled" });
  });

  // #730 review: the code check has to hold against a burst too. Each of
  // these passes the first check before any code is counted (two over the
  // TOTP limit stays within the login one), so without a second check after
  // the password await every one would try a code.
  it("holds the TOTP limit against a burst of concurrent right-password requests", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: RATE_LIMITS.totp.limit + 2 }, () => attempt("000000")),
    );
    const codeOf = (r: PromiseSettledResult<unknown>) =>
      r.status === "rejected" ? (r.reason as { code?: string }).code : "fulfilled";
    expect(results.filter((r) => codeOf(r) === "invalid_totp")).toHaveLength(RATE_LIMITS.totp.limit);
    expect(results.filter((r) => codeOf(r) === "throttled")).toHaveLength(2);
  });

  it("counts wrong passwords against the login limit whether or not a code is sent", async () => {
    for (let i = 0; i < RATE_LIMITS.login.limit; i++) {
      const totpCode = i % 2 === 0 ? "123456" : "";
      await expect(
        authorizeCredentials({ email: EMAIL, password: "wrong", totpCode }, headers),
      ).resolves.toBeNull();
    }
    await expect(attempt("")).rejects.toMatchObject({ code: "throttled" });
    await expect(attempt(currentCode())).rejects.toMatchObject({ code: "throttled" });
  });

  // #708 review: without TRUST_PROXY every client shares this counter, so
  // wrong-password requests carrying a code mustn't use up the member's code
  // attempts; only a caller with the password reaches the code check.
  it("doesn't count a code sent with a wrong password toward the TOTP limit", async () => {
    vi.stubEnv("TRUST_PROXY", "");
    for (let i = 0; i < RATE_LIMITS.totp.limit + 2; i++) {
      await authorizeCredentials({ email: EMAIL, password: "wrong", totpCode: "000000" }, new Headers());
    }
    await expect(
      authorizeCredentials({ email: EMAIL, password: PASSWORD, totpCode: currentCode() }, new Headers()),
    ).resolves.toMatchObject({ email: EMAIL });
  });

  it("keeps another address's counter separate", async () => {
    for (let i = 0; i < RATE_LIMITS.totp.limit; i++) await attempt("000000").catch(() => {});
    const other = new Headers({ "x-forwarded-for": "198.51.100.7" });
    await expect(
      authorizeCredentials({ email: EMAIL, password: PASSWORD, totpCode: currentCode() }, other),
    ).resolves.toMatchObject({ email: EMAIL });
  });

  it("ignores a missing email or password", async () => {
    await expect(authorizeCredentials({ email: EMAIL }, headers)).resolves.toBeNull();
    await expect(authorizeCredentials(undefined)).resolves.toBeNull();
  });
});

describe("authorizeCredentials TOTP codes are one-time (#708)", () => {
  const SECRET = "JBSWY3DPEHPK3PXP";
  const headers = new Headers({ "x-forwarded-for": "203.0.113.10" });
  const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(SECRET) });
  const NOW = new Date("2026-12-11T10:00:10Z").getTime();
  const codeAt = (ms: number) => totp.generate({ timestamp: ms });
  const attempt = (totpCode: string) =>
    authorizeCredentials({ email: EMAIL, password: PASSWORD, totpCode }, headers);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    await db.prisma.user.update({
      where: { email: EMAIL },
      data: { totpEnabled: true, totpSecret: encryptSecret(SECRET), totpLastUsedStep: null },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("refuses a code that has already signed in", async () => {
    const code = codeAt(NOW);
    await expect(attempt(code)).resolves.toMatchObject({ email: EMAIL });
    await expect(attempt(code)).rejects.toMatchObject({ code: "invalid_totp" });
  });

  it("refuses an earlier code once a later one has signed in, but takes the next one", async () => {
    await expect(attempt(codeAt(NOW))).resolves.toMatchObject({ email: EMAIL });
    await expect(attempt(codeAt(NOW - 30_000))).rejects.toMatchObject({ code: "invalid_totp" });
    await expect(attempt(codeAt(NOW + 30_000))).resolves.toMatchObject({ email: EMAIL });
    // The step recorded is the code's own, not the server's current one.
    await expect(attempt(codeAt(NOW + 30_000))).rejects.toMatchObject({ code: "invalid_totp" });
  });

  it("lets only one of two concurrent sign-ins with the same code through", async () => {
    const code = codeAt(NOW);
    const results = await Promise.allSettled([attempt(code), attempt(code)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("accepts a recovery code once, even when it is sent twice at once", async () => {
    await db.prisma.user.update({
      where: { email: EMAIL },
      data: { totpRecoveryCodes: encryptSecret(await hashRecoveryCodes(["ABCDE-12345"])) },
    });
    const results = await Promise.allSettled([attempt("ABCDE-12345"), attempt("ABCDE-12345")]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    await expect(attempt("ABCDE-12345")).rejects.toMatchObject({ code: "invalid_totp" });
  });
});

describe("forwarding headers and the account-wide ceiling (#708)", () => {
  const from = (address: string) => new Headers({ "x-forwarded-for": address });
  const wrong = (headers: Headers) => authorizeCredentials({ email: EMAIL, password: "wrong" }, headers);

  // #708 decision: without TRUST_PROXY every client shares one address, so
  // a per-address limit there would let anyone lock the account for
  // everyone with 10 wrong passwords. Only the account-wide ceiling applies.
  it("without TRUST_PROXY, a stranger's wrong passwords don't lock the member out before the account ceiling", async () => {
    vi.stubEnv("TRUST_PROXY", "");
    for (let i = 0; i < RATE_LIMITS.login.limit; i++) await wrong(from(`198.51.100.${i}`));
    await expect(
      authorizeCredentials({ email: EMAIL, password: PASSWORD }, from("198.51.100.200")),
    ).resolves.toMatchObject({ email: EMAIL });
  });

  it("without TRUST_PROXY, the account ceiling still holds however X-Forwarded-For is rotated, and says so in the log", async () => {
    vi.stubEnv("TRUST_PROXY", "");
    for (let i = 0; i < RATE_LIMITS.loginAccount.limit; i++) await wrong(from(`198.51.100.${i}`));
    await expect(
      authorizeCredentials({ email: EMAIL, password: PASSWORD }, from("198.51.100.200")),
    ).rejects.toMatchObject({ code: "throttled" });
    const event = await db.prisma.securityEventLog.findFirstOrThrow({ where: { type: "LOGIN_THROTTLED" } });
    expect(event.detail).toContain("from all addresses");
  });

  it("without TRUST_PROXY, one account's lockout leaves other members' sign-in alone", async () => {
    vi.stubEnv("TRUST_PROXY", "");
    const other = "other@example.test";
    await db.prisma.user.create({
      data: { name: "Other", email: other, passwordHash: await bcrypt.hash(PASSWORD, 4), role: "MEMBER" },
    });
    for (let i = 0; i < RATE_LIMITS.loginAccount.limit + 5; i++) await wrong(new Headers()).catch(() => null);
    await expect(authorizeCredentials({ email: other, password: PASSWORD }, new Headers())).resolves.toMatchObject({
      email: other,
    });
  });

  it("caps one account's wrong passwords across every address behind a trusted proxy", async () => {
    // Five addresses use up their own budgets, which adds up to the ceiling.
    const perAddress = RATE_LIMITS.login.limit;
    const addresses = Math.ceil(RATE_LIMITS.loginAccount.limit / perAddress);
    for (let a = 0; a < addresses; a++) {
      for (let i = 0; i < perAddress; i++) await wrong(from(`203.0.113.${a}`));
    }
    await expect(
      authorizeCredentials({ email: EMAIL, password: PASSWORD }, from("198.51.100.1")),
    ).rejects.toMatchObject({ code: "throttled" });
  });

  it("doesn't count a right password toward the ceiling", async () => {
    for (let i = 0; i < RATE_LIMITS.loginAccount.limit; i++) {
      await expect(
        authorizeCredentials({ email: EMAIL, password: PASSWORD }, from(`203.0.113.${i % 200}`)),
      ).resolves.toMatchObject({ email: EMAIL });
    }
    await expect(
      authorizeCredentials({ email: EMAIL, password: PASSWORD }, from("198.51.100.1")),
    ).resolves.toMatchObject({ email: EMAIL });
  });

  // #742: deliberate. Clearing the ceiling on success would give a guesser
  // a fresh 50 every time the member signs in.
  it("keeps earlier wrong passwords on the ceiling after a right one", async () => {
    for (let i = 0; i < RATE_LIMITS.loginAccount.limit - 1; i++) await wrong(from(`203.0.113.${i % 200}`));
    await expect(
      authorizeCredentials({ email: EMAIL, password: PASSWORD }, from("198.51.100.1")),
    ).resolves.toMatchObject({ email: EMAIL });
    await wrong(from("203.0.113.250"));
    await expect(
      authorizeCredentials({ email: EMAIL, password: PASSWORD }, from("198.51.100.1")),
    ).rejects.toMatchObject({ code: "throttled" });
  });

  // #708 review: a value in X-Forwarded-For that isn't an IP address (here
  // with a "|" in it) used to get its own counter, and was read back as part
  // of the account name, so neither limit ever fired.
  it("doesn't let a made-up X-Forwarded-For value dodge the limits", async () => {
    // A value that isn't an IP address counts as no address, so the
    // account-wide ceiling holds however many made-up values are sent.
    for (let i = 0; i < RATE_LIMITS.loginAccount.limit; i++) await wrong(from(`x|${i}`));
    await expect(authorizeCredentials({ email: EMAIL, password: PASSWORD }, from("x|new"))).rejects.toMatchObject({
      code: "throttled",
    });
  });

  // #708 review: re-confirmation has its own per-member counter, so a
  // stranger using up the sign-in ceiling can't also stop the signed-in
  // member from changing their password or adding a second factor, and a
  // stolen session rotating addresses gets no more guesses there.
  it("lets the member re-confirm while strangers hold sign-in at the account ceiling", async () => {
    vi.stubEnv("TRUST_PROXY", "");
    const user = await db.prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
    for (let i = 0; i < RATE_LIMITS.loginAccount.limit; i++) await wrong(new Headers());
    await expect(confirmCurrentPassword(user.id, PASSWORD, new Headers(), "test")).resolves.toEqual({ ok: true });
  });

  it("caps wrong re-confirmations per member however the address changes", async () => {
    const user = await db.prisma.user.findUniqueOrThrow({ where: { email: EMAIL } });
    for (let i = 0; i < RATE_LIMITS.reauth.limit; i++) {
      await confirmCurrentPassword(user.id, "wrong", from(`203.0.113.${i}`), "test");
    }
    await expect(confirmCurrentPassword(user.id, PASSWORD, from("198.51.100.1"), "test")).resolves.toMatchObject({
      ok: false,
      status: 429,
    });
  });

});
