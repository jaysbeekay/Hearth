import {
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { prisma } from "@/lib/prisma";
import { env, isAppUrlConfigured } from "@/lib/env";
import {
  SUPPORTED_ALGORITHM_IDS,
  toStoredPasskey,
  toWebAuthnCredential,
  webAuthnUserId,
  type StoredPasskey,
} from "@/lib/passkeyCredential";

// Server side of passkey sign-in and registration (#376). Kept out of
// auth.ts and the route handlers so the challenge and credential checks can
// be unit tested against a real database.

// #628: the Relying Party ID is APP_URL's hostname. Without APP_URL,
// env.appUrl falls back to http://localhost:3000 internally, and a passkey
// registered for "localhost" stops working once APP_URL is set, so passkeys
// stay off until it is.
export const passkeysEnabled = () => isAppUrlConfigured();
export const PASSKEYS_NEED_APP_URL =
  "Passkeys need APP_URL. Set it to the address you open Hearth on, then restart Hearth.";

/** The host the browser sent the request to, read as originCheck.ts reads it. */
export function requestHost(headers: Headers): string | null {
  return headers.get("x-forwarded-host") ?? headers.get("host");
}

/**
 * Why passkeys can't work for a request sent to `host`, or null when they
 * can. Besides an unset APP_URL, that's an APP_URL for another address: an
 * APP_URL of http://localhost:3000 seen from a browser on https://hearth.lan
 * is refused as a "localhost" Relying Party ID (#759 review).
 * Only the host is compared, like originCheck.ts, so TLS ending at a reverse
 * proxy doesn't count as a mismatch.
 */
export function passkeyUnavailableReason(host: string | null): string | null {
  if (!passkeysEnabled()) return PASSKEYS_NEED_APP_URL;
  // The login page calls this on every render, so a malformed APP_URL (say,
  // no scheme) turns passkeys off rather than throwing and taking password
  // sign-in down with it (#759 review).
  let expected: string;
  try {
    expected = new URL(env.appUrl).host;
  } catch {
    return "Passkeys are off: APP_URL isn't a valid URL. Set it to the full address you open Hearth on, such as https://hearth.example.com, then restart Hearth.";
  }
  if (host && host.toLowerCase() !== expected.toLowerCase()) {
    return `Passkeys only work when you open Hearth at ${expected}, the address in APP_URL. Set APP_URL to the address you use, then restart Hearth.`;
  }
  return null;
}

function relyingParty() {
  return { origin: env.appUrl, rpId: new URL(env.appUrl).hostname };
}

/**
 * Deletes challenges past their expiry (#708). A challenge row is only
 * removed when it's used, and anyone can ask for one without signing in, so
 * without this the table only grows.
 */
export async function purgeExpiredPasskeyChallenges(now: Date = new Date()): Promise<number> {
  const { count } = await prisma.passkeyChallenge.deleteMany({ where: { expiresAt: { lte: now } } });
  return count;
}

/**
 * #473 review — the discoverable-credential flow issues its challenge before
 * anyone is identified, so the signature over it is what binds it to a
 * credential. To also bind it to the browser that asked for it, the options
 * route sets this httpOnly, SameSite=Strict cookie to the challenge, and
 * sign-in only accepts the challenge that browser was given: an assertion
 * relayed into another browser or session is refused.
 */
export const PASSKEY_CHALLENGE_COOKIE = "hearth-passkey-challenge";

export function passkeyChallengeCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "strict" as const,
    secure: env.appUrl.startsWith("https:"),
    // Covers the options route and NextAuth's /api/auth/callback/passkey.
    path: "/api/auth",
    maxAge: 5 * 60,
  };
}

/** The challenge cookie's value from a request's Cookie header, if any. */
export function challengeFromCookieHeader(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === PASSKEY_CHALLENGE_COOKIE) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return null;
      }
    }
  }
  return null;
}

/**
 * Atomically use up an authentication challenge. Deleting it before the
 * signature is checked means a challenge is good for exactly one attempt:
 * a failed attempt, or a concurrent replay of a successful one, can't use it
 * again.
 */
async function consumeAuthenticationChallenge(challenge: string): Promise<boolean> {
  const { count } = await prisma.passkeyChallenge.deleteMany({
    where: { challenge, type: "authentication", expiresAt: { gt: new Date() } },
  });
  return count === 1;
}

export type PasskeySignInInput = {
  credentialId?: unknown;
  assertionJSON?: unknown;
  challenge?: unknown;
};

/**
 * The passkey credentials provider's authorize: the user, or null. Every
 * failure returns the same null, so a caller can't tell an unknown
 * credential from a bad signature or a used challenge.
 *
 * `browserChallenge` is the challenge cookie this browser was given by the
 * options route; the submitted challenge must be that one.
 */
export async function authorizePasskey(
  input: PasskeySignInInput | undefined,
  browserChallenge: string | null,
) {
  // No host here: this only checks APP_URL is set and parses.
  if (passkeyUnavailableReason(null)) return null;
  if (
    typeof input?.credentialId !== "string" ||
    typeof input.assertionJSON !== "string" ||
    typeof input.challenge !== "string"
  ) {
    return null;
  }
  if (!browserChallenge || browserChallenge !== input.challenge) return null;

  let assertion: AuthenticationResponseJSON;
  try {
    assertion = JSON.parse(input.assertionJSON);
  } catch {
    return null;
  }
  // The row is looked up by credentialId, so it must be the credential that
  // actually signed.
  if (assertion?.id !== input.credentialId) return null;

  if (!(await consumeAuthenticationChallenge(input.challenge))) return null;

  const passkeyCredential = await prisma.passkeyCredential.findUnique({
    where: { credentialId: input.credentialId },
    include: { user: true },
  });
  if (!passkeyCredential) return null;

  // A discoverable credential returns the user handle it was registered
  // with; when it's there it must be this row's user.
  const userHandle = assertion.response?.userHandle;
  if (
    userHandle &&
    !Buffer.from(userHandle, "base64url").equals(Buffer.from(webAuthnUserId(passkeyCredential.userId)))
  ) {
    return null;
  }

  const { origin, rpId } = relyingParty();
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: assertion,
      expectedChallenge: input.challenge,
      expectedOrigin: origin,
      expectedRPID: rpId,
      credential: toWebAuthnCredential(passkeyCredential),
    });
  } catch {
    return null;
  }
  if (!verification.verified) return null;

  await prisma.passkeyCredential.update({
    where: { id: passkeyCredential.id },
    data: { counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() },
  });

  return {
    id: passkeyCredential.user.id,
    name: passkeyCredential.user.name,
    email: passkeyCredential.user.email,
    role: passkeyCredential.user.role,
  };
}

export type RegistrationResult =
  | { ok: true; stored: StoredPasskey }
  | { ok: false; status: number; error: string };

/**
 * Verify a registration against any of the user's unexpired registration
 * challenges, not just the newest, so starting "Add passkey" in two tabs
 * doesn't fail the first. The challenge that matched is deleted whatever the
 * outcome, so it can't be used twice.
 */
export async function verifyPasskeyRegistration(
  userId: string,
  response: RegistrationResponseJSON,
): Promise<RegistrationResult> {
  const unavailable = passkeyUnavailableReason(null);
  if (unavailable) return { ok: false, status: 503, error: unavailable };
  const pending = await prisma.passkeyChallenge.findMany({
    where: { userId, type: "registration", expiresAt: { gt: new Date() } },
    select: { challenge: true },
  });
  if (pending.length === 0) {
    return { ok: false, status: 400, error: "Challenge not found or expired." };
  }
  const challenges = new Set(pending.map((c) => c.challenge));
  // Set from inside the expectedChallenge callback.
  const matched: { challenge: string | null } = { challenge: null };

  const { origin, rpId } = relyingParty();
  let verification;
  let consumed = false;
  try {
    verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: (challenge) => {
        if (!challenges.has(challenge)) return false;
        matched.challenge = challenge;
        return true;
      },
      expectedOrigin: origin,
      expectedRPID: rpId,
      supportedAlgorithmIDs: SUPPORTED_ALGORITHM_IDS,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Verification failed";
    return { ok: false, status: 400, error: message };
  } finally {
    // Use the matched challenge up whatever the outcome. Only the request
    // whose delete removes the row may succeed, so two parallel requests
    // with the same challenge can't both register.
    if (matched.challenge) {
      const { count } = await prisma.passkeyChallenge.deleteMany({
        where: { userId, type: "registration", challenge: matched.challenge },
      });
      consumed = count === 1;
    }
  }

  if (!consumed) {
    return { ok: false, status: 400, error: "Challenge not found or expired." };
  }
  if (!verification.verified || !verification.registrationInfo) {
    return { ok: false, status: 400, error: "Verification failed." };
  }
  return {
    ok: true,
    stored: toStoredPasskey(verification.registrationInfo.credential, response.response?.transports),
  };
}
