import bcrypt from "bcryptjs";
import { CredentialsSignin } from "next-auth";
import { prisma } from "@/lib/prisma";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { matchTotpStep, consumeRecoveryCode } from "@/lib/totp";
import type { Role } from "@/generated/prisma/enums";
import {
  checkRateLimit,
  clientAddress,
  isKnownAddress,
  recordFailedAttempt,
  refundAttempt,
  resetRateLimit,
} from "@/lib/rateLimit";
import { credentialsThrottle, credentialsThrottleKey, throttleDetail } from "@/lib/signInThrottle";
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
  const key = credentialsThrottleKey(email, address);

  const throttle = credentialsThrottle(normalisedEmail, address, code);
  if (throttle) {
    await logSecurityEvent({
      type: "LOGIN_THROTTLED",
      email: normalisedEmail,
      address,
      detail: throttleDetail(throttle),
    });
    throw new ThrottledSignin();
  }
  // No await between the check above and these lines.
  const perAddress = isKnownAddress(address);
  if (perAddress) recordFailedAttempt("login", key);
  recordFailedAttempt("loginAccount", normalisedEmail);

  const user = await prisma.user.findUnique({ where: { email: normalisedEmail } });
  const valid = user ? await bcrypt.compare(password, user.passwordHash) : false;
  if (!user || !valid) {
    // A wrong password counts toward "login" only.
    await logSecurityEvent({ type: "LOGIN_FAILED", email: normalisedEmail, address });
    return null;
  }
  if (perAddress) refundAttempt("login", key);
  refundAttempt("loginAccount", normalisedEmail);

  if (user.totpEnabled) {
    // "TOTP required" isn't a failed guess: the password was right and the
    // form is simply asking for the second factor next.
    if (!code) {
      resetRateLimit("login", key);
      throw new TotpRequiredSignin();
    }
    // Counted only once the password is right (#708 review): without a
    // known address every client shares this key, and wrong-password
    // requests carrying a code mustn't use up the member's code attempts.
    // A wrong code stays counted. The "totp" limit is checked again here,
    // with no await before the count (#730 review): the check at the top ran
    // before the password lookup, so concurrent right-password requests
    // could all pass it and each try a code.
    const totpLimit = checkRateLimit("totp", key);
    if (!totpLimit.allowed) {
      await logSecurityEvent({
        type: "LOGIN_THROTTLED",
        email: normalisedEmail,
        address,
        detail: throttleDetail({ ...totpLimit, name: "totp" }),
      });
      throw new ThrottledSignin();
    }
    recordFailedAttempt("totp", key);
    if (!(await totpVerified(user, code))) throw new InvalidTotpSignin();
  }

  // Signed in: a member who mistyped a few times shouldn't stay near the limit.
  // The account-wide ceiling is deliberately left alone (#742): it counts
  // guesses from every address, so clearing it here would hand a guesser a
  // fresh budget each time the member signs in. Only the attempt just made
  // was refunded above; a member's own typos won't reach its limit of 50.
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
