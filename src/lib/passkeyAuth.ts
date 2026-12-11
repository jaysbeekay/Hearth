import {
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { checkRateLimit, clientAddress, recordFailedAttempt, resetRateLimit } from "@/lib/rateLimit";
import { logSecurityEvent } from "@/lib/securityEventLog";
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

function relyingParty() {
  return { origin: env.appUrl, rpId: new URL(env.appUrl).hostname };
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

export type PasswordConfirmation =
  | { ok: true }
  | { ok: false; status: number; error: string; retryAfterSeconds?: number };

/**
 * #703 — a passkey signs in on its own, without the password or TOTP,
 * so adding one asks for the password again: a session alone (an unlocked
 * device, a stolen cookie) mustn't be enough to plant a lasting way back in.
 * Wrong passwords count against the same counter as the login form, keyed
 * the same way (account email and client address).
 */
export async function confirmPasswordForPasskey(
  userId: string,
  password: string,
  headers: Headers,
): Promise<PasswordConfirmation> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, passwordHash: true },
  });
  if (!user) return { ok: false, status: 401, error: "Unauthorized" };

  // An invited member who signs in with GitHub may never have set a
  // password: their hash is a random placeholder no one knows. Say so
  // rather than "Incorrect password", and don't count it as a guess.
  // (Setting a password by any link marks every open invitation used.)
  const invites = await prisma.passwordResetToken.findMany({
    where: { userId, purpose: "INVITE" },
    select: { usedAt: true },
  });
  if (invites.length > 0 && invites.every((invite) => invite.usedAt === null)) {
    return {
      ok: false,
      status: 409,
      error:
        "You haven't set a password yet. Set one with your invitation link or Forgot password, then add a passkey.",
    };
  }

  const address = clientAddress(headers);
  const key = `${user.email.toLowerCase().trim()}|${address}`;
  const throttle = checkRateLimit("login", key);
  if (!throttle.allowed) {
    await logSecurityEvent({ type: "LOGIN_THROTTLED", userId, email: user.email, address });
    return {
      ok: false,
      status: 429,
      error: "Too many attempts. Try again later.",
      retryAfterSeconds: throttle.retryAfterSeconds,
    };
  }

  // Counted before the bcrypt await, in the same synchronous step as the
  // check, so concurrent guesses can't all pass while the counter is empty.
  // A right password clears it, as a successful sign-in does.
  recordFailedAttempt("login", key);
  if (!(await bcrypt.compare(password, user.passwordHash))) {
    await logSecurityEvent({
      type: "LOGIN_FAILED",
      userId,
      email: user.email,
      address,
      detail: "Wrong password when adding a passkey",
    });
    return { ok: false, status: 403, error: "Incorrect password." };
  }
  resetRateLimit("login", key);
  return { ok: true };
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
