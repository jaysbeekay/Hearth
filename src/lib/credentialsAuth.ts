import bcrypt from "bcryptjs";
import { CredentialsSignin } from "next-auth";
import { prisma } from "@/lib/prisma";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { matchTotpStep, consumeRecoveryCode } from "@/lib/totp";
import type { Role } from "@/generated/prisma/enums";
import {
  checkRateLimit,
  clientAddress,
  recordFailedAttempt,
  refundAttempt,
  resetRateLimit,
  type RateLimitResult,
} from "@/lib/rateLimit";
import { logSecurityEvent } from "@/lib/securityEventLog";

// Server side of password (+ TOTP) sign-in. Kept out of auth.ts so it can be
// unit tested against a real database, and so the throttle lives where every
// route into the credentials provider passes: the login form's server action
// and NextAuth's own credentials callback route both end up here (#702).

export class TotpRequiredSignin extends CredentialsSignin {
  code = "totp_required";
}

export class InvalidTotpSignin extends CredentialsSignin {
  code = "invalid_totp";
}

export class ThrottledSignin extends CredentialsSignin {
  code = "throttled";
}

/**
 * The throttle key for a sign-in attempt. Keyed by account *and* address:
 * keying on the account alone would let an attacker lock every household
 * member out by guessing against each in turn, and keying on the address
 * alone would lock out a whole household behind one NAT.
 */
export function credentialsThrottleKey(email: string, headers: Headers): string {
  return `${email.toLowerCase().trim()}|${clientAddress(headers)}`;
}

/**
 * The limit blocking this attempt, if any. A wrong password always counts
 * toward "login", and a wrong code toward "totp", so an attempt that carries
 * a code has to be under both: otherwise sending any code would move
 * password guesses onto the TOTP counter and add its budget to the login one.
 */
export function credentialsThrottle(email: string, key: string, totpCode: string): RateLimitResult | null {
  const names = totpCode ? (["login", "totp"] as const) : (["login"] as const);
  for (const name of names) {
    const result = checkRateLimit(name, key);
    if (!result.allowed) return result;
  }
  // #708: the account-wide ceiling, keyed by the email itself (not split
  // back out of `key`, which an email containing "|" would misread).
  const account = checkRateLimit("loginAccount", email.toLowerCase().trim());
  return account.allowed ? null : account;
}

interface CredentialsUser {
  id: string;
  name: string | null;
  email: string;
  role: Role;
}

async function totpVerified(
  user: {
    id: string;
    totpSecret: string | null;
    totpRecoveryCodes: string | null;
    totpLastUsedStep: number | null;
  },
  code: string,
): Promise<boolean> {
  const secret = user.totpSecret ? decryptSecret(user.totpSecret) : null;
  const step = secret ? matchTotpStep(secret, code, user.totpLastUsedStep) : null;
  if (step !== null) {
    // #708: each code signs in once. Recorded conditionally, so two
    // sign-ins racing with the same code can't both get through.
    const { count } = await prisma.user.updateMany({
      where: {
        id: user.id,
        OR: [{ totpLastUsedStep: null }, { totpLastUsedStep: { lt: step } }],
      },
      data: { totpLastUsedStep: step },
    });
    return count === 1;
  }
  if (!user.totpRecoveryCodes) return false;

  const hashesJson = decryptSecret(user.totpRecoveryCodes);
  const remaining = await consumeRecoveryCode(code, hashesJson);
  if (remaining === null) return false;
  // Conditional on the codes being unchanged, so the same recovery code
  // used twice at once is accepted only once (#708). Two different codes
  // sent at once can refuse one of them; it isn't used up, so a retry works.
  const { count } = await prisma.user.updateMany({
    where: { id: user.id, totpRecoveryCodes: user.totpRecoveryCodes },
    data: { totpRecoveryCodes: encryptSecret(remaining) },
  });
  return count === 1;
}

/**
 * The credentials provider's authorize(). Only failures count toward the
 * throttle in the end (see checkRateLimit's note), and a throttled caller is
 * refused before the password is even compared. Each attempt is counted
 * up front, in the same synchronous step as the check, and refunded once it
 * turns out not to be a failure: counting only after the bcrypt await would
 * let a burst of concurrent guesses all pass the check together.
 */
export async function authorizeCredentials(
  credentials: Partial<Record<string, unknown>> | undefined,
  headers: Headers = new Headers(),
): Promise<CredentialsUser | null> {
  const email = credentials?.email;
  const password = credentials?.password;
  if (typeof email !== "string" || typeof password !== "string") return null;

  const code = typeof credentials?.totpCode === "string" ? credentials.totpCode.trim() : "";
  const normalisedEmail = email.toLowerCase().trim();
  const address = clientAddress(headers);
  const key = credentialsThrottleKey(email, headers);

  if (credentialsThrottle(normalisedEmail, key, code)) {
    await logSecurityEvent({ type: "LOGIN_THROTTLED", email: normalisedEmail, address });
    throw new ThrottledSignin();
  }
  // No await between the check above and these two lines.
  recordFailedAttempt("login", key);
  recordFailedAttempt("loginAccount", normalisedEmail);
  if (code) recordFailedAttempt("totp", key);

  const user = await prisma.user.findUnique({ where: { email: normalisedEmail } });
  const valid = user ? await bcrypt.compare(password, user.passwordHash) : false;
  if (!user || !valid) {
    // A wrong password counts toward "login" only.
    if (code) refundAttempt("totp", key);
    await logSecurityEvent({ type: "LOGIN_FAILED", email: normalisedEmail, address });
    return null;
  }
  refundAttempt("login", key);
  refundAttempt("loginAccount", normalisedEmail);

  if (user.totpEnabled) {
    // "TOTP required" isn't a failed guess: the password was right and the
    // form is simply asking for the second factor next.
    if (!code) {
      resetRateLimit("login", key);
      throw new TotpRequiredSignin();
    }
    // A wrong code stays counted toward "totp".
    if (!(await totpVerified(user, code))) throw new InvalidTotpSignin();
  }

  // Signed in: a member who mistyped a few times shouldn't stay near the limit.
  resetRateLimit("login", key);
  resetRateLimit("totp", key);
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

/**
 * The credentials provider's options, shared by src/lib/auth.ts and the
 * tests so the tests exercise the same wiring NextAuth runs.
 */
export const credentialsProviderOptions = {
  credentials: {
    email: { label: "Email" },
    password: { label: "Password", type: "password" },
    totpCode: { label: "Two-factor code" },
  },
  // Throttled in authorizeCredentials itself, so NextAuth's credentials
  // callback route can't be used to skip the login form's limit (#702).
  authorize: (credentials: Partial<Record<string, unknown>>, request: Request | undefined) =>
    authorizeCredentials(credentials, request?.headers ?? new Headers()),
};
