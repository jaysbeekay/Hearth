import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { clientAddress, isKnownAddress, recordFailedAttempt, refundAttempt, resetRateLimit } from "@/lib/rateLimit";
import { credentialsThrottle, credentialsThrottleKey, throttleDetail } from "@/lib/signInThrottle";
import { logSecurityEvent } from "@/lib/securityEventLog";

export type PasswordConfirmation =
  | { ok: true }
  | { ok: false; status: number; error: string; retryAfterSeconds?: number };

/**
 * Asks for the account password again before a change a session alone
 * mustn't be enough for: adding a passkey (#703) or turning on two-factor
 * (#708). Either would give whoever holds the session (an unlocked device, a
 * stolen cookie) a lasting way in, or lock the member out. Wrong passwords
 * count against the same counter as the login form, keyed the same way
 * (account email and client address).
 *
 * `action` finishes the sentences shown and logged, e.g. "add a passkey".
 */
export async function confirmCurrentPassword(
  userId: string,
  password: string,
  headers: Headers,
  action: string,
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
        `You haven't set a password yet. Set one with your invitation link or Forgot password, then ${action}.`,
    };
  }

  const address = clientAddress(headers);
  const key = credentialsThrottleKey(user.email, address);
  // #708: the same limits as sign-in, account-wide ceiling included, so a
  // stolen session can't rotate addresses to guess the password here.
  const email = user.email.toLowerCase().trim();
  const throttle = credentialsThrottle(email, address, "");
  if (throttle) {
    await logSecurityEvent({
      type: "LOGIN_THROTTLED",
      userId,
      email: user.email,
      address,
      detail: throttleDetail(throttle),
    });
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
  // "login" counts only where it's checked: per address, when known.
  if (isKnownAddress(address)) recordFailedAttempt("login", key);
  recordFailedAttempt("loginAccount", email);
  if (!(await bcrypt.compare(password, user.passwordHash))) {
    await logSecurityEvent({
      type: "LOGIN_FAILED",
      userId,
      email: user.email,
      address,
      detail: `Wrong password when trying to ${action}`,
    });
    return { ok: false, status: 403, error: "Incorrect password." };
  }
  resetRateLimit("login", key);
  refundAttempt("loginAccount", email);
  return { ok: true };
}
