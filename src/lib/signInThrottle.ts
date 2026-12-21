import { checkRateLimit, isKnownAddress, RATE_LIMITS, type RateLimitResult } from "@/lib/rateLimit";

// The sign-in limits, shared by the credentials provider (credentialsAuth.ts),
// the login form's action and password re-confirmation (confirmPassword.ts).
// Kept apart from credentialsAuth.ts so re-confirmation doesn't pull in
// next-auth.

/**
 * The key for the per-address sign-in limits ("login", "totp"). Keyed by
 * account *and* address, so one client guessing can't lock the account for
 * everyone else and one NAT can't lock out a whole household. The
 * account-wide ceiling ("loginAccount") is keyed by the email alone.
 */
export function credentialsThrottleKey(email: string, address: string): string {
  return `${email.toLowerCase().trim()}|${address}`;
}

/**
 * The per-address limits a sign-in attempt counts toward. "login" applies
 * only when the address tells clients apart: without TRUST_PROXY every
 * client shares one address, and 10 wrong passwords from anyone would lock
 * the account for everyone, so the account-wide ceiling is the limit there
 * (#708). A wrong code always counts toward "totp", which only a caller
 * who already has the password can reach.
 */
function perAddressLimits(address: string, totpCode: string): ("login" | "totp")[] {
  const names: ("login" | "totp")[] = isKnownAddress(address) ? ["login"] : [];
  if (totpCode) names.push("totp");
  return names;
}

/**
 * The limit blocking this attempt, if any. A wrong password always counts
 * toward "login", and a wrong code toward "totp", so an attempt that carries
 * a code has to be under both: otherwise sending any code would move
 * password guesses onto the TOTP counter and add its budget to the login one.
 */
export function credentialsThrottle(email: string, address: string, totpCode: string): SignInThrottle | null {
  const key = credentialsThrottleKey(email, address);
  for (const name of perAddressLimits(address, totpCode)) {
    const result = checkRateLimit(name, key);
    if (!result.allowed) return { ...result, name };
  }
  // #708: the account-wide ceiling, keyed by the email itself.
  const account = checkRateLimit("loginAccount", email.toLowerCase().trim());
  return account.allowed ? null : { ...account, name: "loginAccount" };
}

export type SignInThrottle = RateLimitResult & { name: "login" | "totp" | "loginAccount" };

/**
 * The Security log detail for a refused sign-in. The account-wide ceiling
 * refuses the right password too, from anywhere, so an admin seeing members
 * locked out needs to know it was that one (#708 review).
 */
export function throttleDetail(throttle: SignInThrottle): string {
  const minutes = Math.ceil(RATE_LIMITS[throttle.name].windowMs / 60_000);
  if (throttle.name === "loginAccount") {
    return `Too many wrong passwords for this account from all addresses; sign-in is paused for up to ${minutes} minutes`;
  }
  if (throttle.name === "totp") return `Too many wrong two-factor codes; paused for up to ${minutes} minutes`;
  return `Too many wrong passwords from this address; paused for up to ${minutes} minutes`;
}
