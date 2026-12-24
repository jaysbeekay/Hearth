import { isIP } from "node:net";
// In-process rate limiting for the endpoints worth brute-forcing (#155):
// login, TOTP codes, recovery codes, password reset and passkey challenges,
// plus the expensive OCR/AI paths.
//
// Deliberately dependency-free and in-memory. Hearth is a single-container,
// single-household deployment — there's no second instance for a shared
// counter to coordinate with, and requiring Redis to get basic throttling
// would be a poor trade for a self-hoster. The consequences are worth being
// explicit about: counters reset when the process restarts, and they aren't
// shared if someone does run multiple replicas behind a load balancer.
//
// Limits are keyed by identity *and* client address where both are known, so
// one attacker can't lock every account out by guessing against each in turn,
// and a shared NAT egress doesn't lock out a whole household.

interface Bucket {
  count: number;
  resetAt: number;
}

// Kept on globalThis, not in module scope: Next.js can load this module more
// than once in one process (route handlers and server actions are bundled
// separately), and each copy would otherwise keep its own counters, so a
// limit enforced on one route would not be seen by another (#702).
declare global {
  var __hearthRateLimitBuckets: Map<string, Bucket> | undefined;
}
const buckets: Map<string, Bucket> = (globalThis.__hearthRateLimitBuckets ??= new Map());

// Keeps the map from growing without bound on a long-running process. Cheap:
// it only runs when a key is touched, and only walks expired entries.
let lastSweep = 0;
const SWEEP_INTERVAL_MS = 60_000;

function sweep(now: number) {
  if (now - lastSweep < SWEEP_INTERVAL_MS) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(key);
  }
}

export interface RateLimitRule {
  /** Maximum attempts allowed inside the window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  /** Attempts left in the current window. */
  remaining: number;
  /** Seconds until the window resets — for a Retry-After header or message. */
  retryAfterSeconds: number;
}

// Named rules rather than magic numbers at each call site, so the whole
// policy is visible in one place.
export const RATE_LIMITS = {
  // Password guessing. Deliberately strict: a household has a handful of
  // users, so a legitimate person hitting 10 failures in 15 minutes is
  // already unusual.
  login: { limit: 10, windowMs: 15 * 60_000 },
  // Wrong passwords for one account from every address together (#708), so
  // rotating addresses behind a trusted proxy can't multiply the login
  // budget without end. Higher than login, so one address guessing can't
  // lock the account out by itself.
  loginAccount: { limit: 50, windowMs: 15 * 60_000 },
  // Wrong passwords when re-confirming before a sensitive change, per
  // member (#708 review). Its own counter, not the sign-in ones: a stranger
  // using up the account-wide sign-in ceiling mustn't also stop the signed-in
  // member from changing their password or adding a second factor, and
  // keyed by member it holds however a stolen session rotates addresses.
  reauth: { limit: 10, windowMs: 15 * 60_000 },
  // Six digits is a million possibilities, but a 30-second step and a
  // tolerance window make untethered guessing viable without a cap.
  totp: { limit: 8, windowMs: 10 * 60_000 },
  // Recovery codes are high-entropy but single-use and long-lived.
  recoveryCode: { limit: 5, windowMs: 60 * 60_000 },
  // Reset requests send mail; the cap is as much about not turning the app
  // into a mail relay as about enumeration.
  passwordReset: { limit: 5, windowMs: 60 * 60_000 },
  // Challenge issuance — each one writes a row.
  passkeyChallenge: { limit: 20, windowMs: 15 * 60_000 },
  // The same, for every client together when the address isn't known
  // (no TRUST_PROXY). Higher, so one client can't use up everyone's
  // passkey sign-ins (#708); it still bounds the rows written.
  passkeyChallengeShared: { limit: 200, windowMs: 15 * 60_000 },
  // OCR and AI extraction spawn processes or bill a third-party key.
  documentExtraction: { limit: 30, windowMs: 5 * 60_000 },
  // Longer-horizon companion to documentExtraction — bounds total daily
  // spend/load even across many separate 5-minute windows, e.g. someone
  // scripting requests to stay just under the burst limit. 200 is generous
  // enough to cover migrating a household's whole paper trail in one sitting.
  documentExtractionDaily: { limit: 200, windowMs: 24 * 60 * 60_000 },
  // Chat turns bill the household's own API key.
  chat: { limit: 60, windowMs: 5 * 60_000 },
  // Daily companion to chat, same rationale as documentExtractionDaily.
  chatDaily: { limit: 500, windowMs: 24 * 60 * 60_000 },
  // Wrong MCP bearer tokens, per client address. /api/mcp skips the session
  // login, so this is its brute-force guard; same budget as password guessing.
  mcpAuth: { limit: 10, windowMs: 15 * 60_000 },
  // The same, for every client together when the address isn't known. The
  // tokens are long random strings, so the higher cap still makes guessing
  // hopeless, while one client can't lock every agent out with 10 tries.
  mcpAuthShared: { limit: 100, windowMs: 15 * 60_000 },
  // Requests per authorized MCP token. An agent makes a handful of calls per
  // question, so 300 in 5 minutes only stops a runaway loop.
  mcpRequests: { limit: 300, windowMs: 5 * 60_000 },
  // Import proposals per MCP token (#529). Generous enough to load a
  // household's paperwork in one sitting; the pending-queue cap
  // (MAX_PENDING_IMPORTS) bounds the total either way.
  mcpImport: { limit: 100, windowMs: 60 * 60_000 },
  // Security-log rows for MCP auth failures, across all addresses. Without a
  // proxy a client can rotate X-Forwarded-For past mcpAuth, so this keeps a
  // wrong-token flood from writing unbounded rows and burying the log.
  mcpAuthLog: { limit: 30, windowMs: 15 * 60_000 },
  // Security-log rows for password reset requests, across all addresses, for
  // the same reason: anyone can ask for a reset without signing in, and
  // unbounded rows would push real sign-in failures off the log.
  passwordResetLog: { limit: 30, windowMs: 60 * 60_000 },
} as const satisfies Record<string, RateLimitRule>;

export type RateLimitName = keyof typeof RATE_LIMITS;

/**
 * Reports whether a caller is currently over the limit, WITHOUT counting this
 * call. Pair it with recordFailedAttempt() on authentication paths, where only
 * failures should count — a successful sign-in redirects (throws), so counting
 * every attempt would leave the increment in place and eventually lock out
 * someone whose only crime was signing in on several devices.
 */
export function checkRateLimit(
  name: RateLimitName,
  identifier: string,
  now = Date.now(),
): RateLimitResult {
  const rule = RATE_LIMITS[name];
  const existing = buckets.get(`${name}:${identifier}`);

  if (!existing || existing.resetAt <= now) {
    return { allowed: true, remaining: rule.limit, retryAfterSeconds: 0 };
  }

  const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  return {
    allowed: existing.count < rule.limit,
    remaining: Math.max(0, rule.limit - existing.count),
    retryAfterSeconds,
  };
}

/** Counts one failure toward the limit. */
export function recordFailedAttempt(
  name: RateLimitName,
  identifier: string,
  now = Date.now(),
): void {
  consumeRateLimit(name, identifier, now);
}

/**
 * Records an attempt and reports whether it may proceed.
 *
 * Right model for cost-based limits (OCR, AI) where every call is expensive
 * whether or not it succeeds. For authentication use checkRateLimit() plus
 * recordFailedAttempt() instead.
 */
export function consumeRateLimit(
  name: RateLimitName,
  identifier: string,
  now = Date.now(),
): RateLimitResult {
  const rule = RATE_LIMITS[name];
  sweep(now);

  const key = `${name}:${identifier}`;
  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + rule.windowMs });
    return { allowed: true, remaining: rule.limit - 1, retryAfterSeconds: 0 };
  }

  existing.count += 1;
  const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));

  if (existing.count > rule.limit) {
    return { allowed: false, remaining: 0, retryAfterSeconds };
  }

  return {
    allowed: true,
    remaining: rule.limit - existing.count,
    retryAfterSeconds,
  };
}

/**
 * Gives back one attempt counted with recordFailedAttempt(). Lets an
 * authentication path count an attempt *before* its first await (so
 * concurrent requests can't all pass the check while the counter is still
 * empty) and refund it once the attempt turns out not to be a failure.
 */
export function refundAttempt(name: RateLimitName, identifier: string): void {
  const bucket = buckets.get(`${name}:${identifier}`);
  if (bucket && bucket.count > 0) bucket.count -= 1;
}

/**
 * Clears a counter — call after a successful authentication so a user who
 * mistyped a few times isn't still near the limit afterwards.
 */
export function resetRateLimit(name: RateLimitName, identifier: string): void {
  buckets.delete(`${name}:${identifier}`);
}

/**
 * Like consumeRateLimit, but checks and records several rules together for
 * the same identifier — a short burst window layered under a longer daily
 * ceiling — and reports the most restrictive result. Every rule is recorded
 * even when an earlier one already blocks, so a request that trips the
 * daily cap still counts toward the burst window too.
 */
export function consumeLayeredRateLimit(
  names: RateLimitName[],
  identifier: string,
  now = Date.now(),
): RateLimitResult {
  const results = names.map((name) => consumeRateLimit(name, identifier, now));
  // The longest wait of the limits that refused: until then it stays refused.
  const blocked = results.filter((r) => !r.allowed);
  if (blocked.length > 0) return blocked.reduce((a, b) => (b.retryAfterSeconds > a.retryAfterSeconds ? b : a));
  return results.reduce((worst, r) => (r.remaining < worst.remaining ? r : worst));
}

/** Test seam. */
export function __clearAllRateLimits(): void {
  buckets.clear();
  lastSweep = 0;
}

/** What clientAddress() returns when it can't tell clients apart. */
export const UNKNOWN_ADDRESS = "unknown";

/**
 * The client address for rate-limit keys (#708). Forwarding headers are only
 * believed when TRUST_PROXY=true says a reverse proxy in front of Hearth sets
 * them: reached directly, a client writes its own X-Forwarded-For (Next.js
 * only fills it in when it's missing), so every request shares one "unknown"
 * address instead. Behind a trusted proxy the last X-Forwarded-For entry is
 * used, the one that proxy added; entries before it came from the client.
 * Only ever part of a rate-limit key or a log line, never an authorization.
 */
export function clientAddress(headers: Headers): string {
  if (process.env.TRUST_PROXY !== "true") {
    warnUntrustedForwarding(headers);
    return UNKNOWN_ADDRESS;
  }
  const forwarded = headers.get("x-forwarded-for");
  const last = forwarded?.split(",").at(-1)?.trim();
  // Only an IP address counts: anything else would be a value someone typed.
  return last && isIP(last) ? last : UNKNOWN_ADDRESS;
}

declare global {
  var __hearthWarnedUntrustedForwarding: boolean | undefined;
}

/**
 * Says once per process when a forwarding header arrives without
 * TRUST_PROXY (#708 review): an install behind its own proxy that upgraded
 * without setting it otherwise loses per-address limits and Security log
 * addresses silently. Reached directly, a client can send the header too,
 * so this is a hint to check the setting, not proof of a proxy.
 */
function warnUntrustedForwarding(headers: Headers): void {
  if (globalThis.__hearthWarnedUntrustedForwarding) return;
  if (!headers.has("x-forwarded-for") && !headers.has("x-real-ip")) return;
  globalThis.__hearthWarnedUntrustedForwarding = true;
  console.warn(
    "[rate-limit] A request carried X-Forwarded-For or X-Real-IP, but TRUST_PROXY isn't true, so it is ignored and " +
      "every client shares one address for rate limits. If a reverse proxy sets it, set TRUST_PROXY=true.",
  );
}

/** Test seam. */
export function __resetUntrustedForwardingWarning(): void {
  globalThis.__hearthWarnedUntrustedForwarding = false;
}

/**
 * Whether an address from clientAddress() tells one client from another.
 * When it doesn't, every client shares it, so a limit keyed by it alone is a
 * limit on everyone: callers key by account instead, or use a higher shared
 * cap, so one client can't lock everyone else out (#708).
 */
export function isKnownAddress(address: string): boolean {
  return address !== UNKNOWN_ADDRESS;
}

/** The passkey challenge limit for an address (see isKnownAddress). */
export function passkeyChallengeLimit(address: string): "passkeyChallenge" | "passkeyChallengeShared" {
  return isKnownAddress(address) ? "passkeyChallenge" : "passkeyChallengeShared";
}

/** The MCP wrong-token limit for an address (see isKnownAddress). */
export function mcpAuthLimit(address: string): "mcpAuth" | "mcpAuthShared" {
  return isKnownAddress(address) ? "mcpAuth" : "mcpAuthShared";
}
