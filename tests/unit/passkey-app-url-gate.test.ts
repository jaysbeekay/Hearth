import bcrypt from "bcryptjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import {
  ORIGIN,
  authenticationResponse,
  makeAuthenticator,
  newChallenge,
  registrationResponse,
  v9Row,
} from "../helpers/softAuthenticator";
import { __clearAllRateLimits } from "@/lib/rateLimit";
import { auth } from "@/lib/auth";

// #628 — passkeys use APP_URL's hostname as the Relying Party ID. Without
// APP_URL, env.appUrl falls back to http://localhost:3000, so registration
// either failed with a generic error or stored a localhost passkey that
// stops working once APP_URL is set. Everything passkey-related now refuses
// until APP_URL is set. The soft authenticator signs for localhost:3000, the
// same address the fallback uses, so each refusal below is one that main let
// through.
delete process.env.APP_URL;
delete process.env.RENDER_EXTERNAL_URL;
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers({ "x-forwarded-for": "203.0.113.5" })),
}));
const { POST: registerOptions } = await import("@/app/api/auth/passkey/register/options/route");
const { POST: registerVerify } = await import("@/app/api/auth/passkey/register/verify/route");
const { POST: authenticateOptions } = await import("@/app/api/auth/passkey/authenticate/options/route");
const { authorizePasskey, verifyPasskeyRegistration, passkeyUnavailableReason, requestHost, PASSKEYS_NEED_APP_URL } =
  await import("@/lib/passkeyAuth");

const db = setupTestDb();
const PASSWORD = "the-members-password-1";
let userId: string;

beforeEach(async () => {
  vi.stubEnv("APP_URL", "");
  vi.stubEnv("RENDER_EXTERNAL_URL", "");
  __clearAllRateLimits();
  const user = await createTestUser();
  userId = user.id;
  await db.prisma.user.update({
    where: { id: userId },
    data: { passwordHash: await bcrypt.hash(PASSWORD, 4) },
  });
  vi.mocked(auth).mockResolvedValue({ user: { id: userId }, expires: "" } as never);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const post = (path: string, body: unknown, host?: string) =>
  new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(host ? { host } : {}) },
    body: JSON.stringify(body),
  });

async function seedChallenge(type: "authentication" | "registration", owner: string | null) {
  const challenge = newChallenge();
  await db.prisma.passkeyChallenge.create({
    data: { userId: owner, challenge, type, expiresAt: new Date(Date.now() + 60_000) },
  });
  return challenge;
}

describe("passkeys with APP_URL unset (#628)", () => {
  it("register/options refuses with the APP_URL reason and issues no challenge", async () => {
    const res = await registerOptions(post("/api/auth/passkey/register/options", { password: PASSWORD }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe(PASSKEYS_NEED_APP_URL);
    expect(await db.prisma.passkeyChallenge.count()).toBe(0);
  });

  it("register/options still answers 401 to a signed-out request", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    const res = await registerOptions(post("/api/auth/passkey/register/options", { password: PASSWORD }));
    expect(res.status).toBe(401);
  });

  it("authenticate/options refuses and issues no challenge or cookie", async () => {
    const res = await authenticateOptions(post("/api/auth/passkey/authenticate/options", {}));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe(PASSKEYS_NEED_APP_URL);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await db.prisma.passkeyChallenge.count()).toBe(0);
  });

  it("register/verify refuses a valid localhost registration and stores nothing", async () => {
    const challenge = await seedChallenge("registration", userId);
    const response = registrationResponse(makeAuthenticator(), challenge);
    const res = await registerVerify(post("/api/auth/passkey/register/verify", { response }));
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe(PASSKEYS_NEED_APP_URL);
    expect(await db.prisma.passkeyCredential.count()).toBe(0);
  });

  it("verifyPasskeyRegistration refuses before touching the challenge", async () => {
    const challenge = await seedChallenge("registration", userId);
    const result = await verifyPasskeyRegistration(
      userId,
      registrationResponse(makeAuthenticator(), challenge),
    );
    expect(result).toEqual({ ok: false, status: 503, error: PASSKEYS_NEED_APP_URL });
    expect(await db.prisma.passkeyChallenge.count()).toBe(1);
  });

  it("the passkey provider refuses a valid localhost sign-in", async () => {
    const authenticator = makeAuthenticator();
    await db.prisma.passkeyCredential.create({ data: { userId, ...v9Row(authenticator, 0) } });
    const challenge = await seedChallenge("authentication", null);
    const assertion = authenticationResponse(authenticator, challenge);
    const input = { credentialId: assertion.id, assertionJSON: JSON.stringify(assertion), challenge };
    expect(await authorizePasskey(input, challenge)).toBeNull();
  });

  it("counts RENDER_EXTERNAL_URL as set, as the rest of the app does", async () => {
    vi.stubEnv("RENDER_EXTERNAL_URL", ORIGIN);
    const res = await authenticateOptions(post("/api/auth/passkey/authenticate/options", {}));
    expect(res.status).toBe(200);
  });
});

// #759 review: docker-compose.yml passes APP_URL=${APP_URL:-http://localhost:3000},
// so a Compose install that never set it does have APP_URL, for localhost.
// Opened at any other address, passkeys still can't work.
describe("passkeys with APP_URL for another address (#628, #759 review)", () => {
  beforeEach(() => {
    vi.stubEnv("APP_URL", ORIGIN);
  });
  const LAN = "192.168.1.10:3000";

  it("register/options refuses from another host and issues no challenge", async () => {
    const res = await registerOptions(
      post("/api/auth/passkey/register/options", { password: PASSWORD }, LAN),
    );
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/only work when you open Hearth at localhost:3000/);
    expect(await db.prisma.passkeyChallenge.count()).toBe(0);
  });

  it("authenticate/options refuses from another host", async () => {
    const res = await authenticateOptions(post("/api/auth/passkey/authenticate/options", {}, LAN));
    expect(res.status).toBe(503);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await db.prisma.passkeyChallenge.count()).toBe(0);
  });

  it("register/verify refuses from another host and stores nothing", async () => {
    const challenge = await seedChallenge("registration", userId);
    const response = registrationResponse(makeAuthenticator(), challenge);
    const res = await registerVerify(post("/api/auth/passkey/register/verify", { response }, LAN));
    expect(res.status).toBe(503);
    expect(await db.prisma.passkeyCredential.count()).toBe(0);
  });

  it("works at APP_URL's own host, whatever its case", async () => {
    const res = await registerOptions(
      post("/api/auth/passkey/register/options", { password: PASSWORD }, "LocalHost:3000"),
    );
    expect(res.status).toBe(200);
  });

  // #759 review (Codex): the login page calls this on every render, so a
  // malformed APP_URL must turn passkeys off, not throw and break password
  // sign-in.
  it("turns passkeys off, without throwing, when APP_URL isn't a URL", async () => {
    vi.resetModules();
    vi.stubEnv("APP_URL", "hearth.example.com");
    const fresh = await import("@/lib/passkeyAuth");
    expect(() => fresh.passkeyUnavailableReason("hearth.example.com")).not.toThrow();
    expect(fresh.passkeyUnavailableReason("hearth.example.com")).toMatch(/APP_URL isn't a valid URL/);
  });

  it("prefers X-Forwarded-Host, as the origin check does", () => {
    const viaProxy = new Headers({ host: "hearth:3000", "x-forwarded-host": "localhost:3000" });
    expect(requestHost(viaProxy)).toBe("localhost:3000");
    expect(passkeyUnavailableReason(requestHost(viaProxy))).toBeNull();
    expect(passkeyUnavailableReason(requestHost(new Headers({ host: "hearth:3000" })))).not.toBeNull();
  });
});
