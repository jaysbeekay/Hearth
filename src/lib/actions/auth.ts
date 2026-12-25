"use server";

import bcrypt from "bcryptjs";
import { createHash, randomUUID, timingSafeEqual } from "crypto";
import { AuthError, CredentialsSignin } from "next-auth";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { prisma } from "@/lib/prisma";
import { auth, authIncludingPasswordChangeDue, signIn, signOut } from "@/lib/auth";
import {
  changePasswordSchema,
  createUserSchema,
  createUserWithPasswordSchema,
  deleteOwnAccountSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  setMemberPasswordSchema,
  setupSchema,
  updateMemberRoleSchema,
} from "@/lib/validation/auth";
import { formDataToStringValues } from "@/lib/form-state";
import { isKnownModuleKey } from "@/lib/modules/enablement";
import { ASSISTANT_ENABLED_KEY } from "@/lib/assistant/enablement";
import type { ModuleKey } from "@/lib/modules/registry";
import { DATE_FORMAT_OPTIONS, REGION_OPTIONS } from "@/lib/utils";
import { isUserTimeZoneOption } from "@/lib/timezones";
import { OWN_EMAIL_PASSWORD_MESSAGE, isOwnEmail } from "@/lib/commonPasswords";
import { isOfferedCurrency } from "@/lib/currencyCodes";
import { env, isAppUrlConfigured, isSetupTokenRequired } from "@/lib/env";
import { generateToken, hashToken } from "@/lib/crypto";
import { buildConfiguredAppUrl, isUsableOneTimeToken } from "@/lib/authTokens";
import {
  checkRateLimit,
  clientAddress,
  isKnownAddress,
  consumeRateLimit,
  RATE_LIMITS,
} from "@/lib/rateLimit";
import { getHouseholdCurrency, isSmtpConfigured } from "@/lib/appSettings";
import { sendInvitationEmail, sendPasswordResetEmail } from "@/lib/notifications/email";
import { logSecurityEvent } from "@/lib/securityEventLog";
import { confirmCurrentPassword } from "@/lib/confirmPassword";
import { findOtherAdmin, LastAdminError, removeMember } from "@/lib/removeMember";
import { safeCallbackPath } from "@/lib/callbackUrl";
import { credentialsThrottle, throttleDetail } from "@/lib/signInThrottle";
import { issueState } from "@/lib/validation/issues";
import { pushEndpointSchema } from "@/lib/validation/push";
import { CHANGE_PASSWORD_PATH } from "@/lib/passwordChangeDue";
import { endSession } from "@/lib/sessionRevocation";

export type ActionState = {
  error?: string;
  /** #406 — the form field `error` belongs to; shown under that field. */
  field?: string;
  success?: string;
  values?: Record<string, string>;
  totpRequired?: boolean;
} | null;

// Password is intentionally excluded — never echo it back to the form.
const CREATE_USER_FORM_FIELDS = ["name", "email", "role"];


// Thrown inside the setup transaction to roll it back when another request won
// the race; carried as a class so it can be told apart from a real DB failure.
class SetupAlreadyCompletedError extends Error {}

// Compares two secrets without leaking their contents through response timing.
// Lengths are hashed first so unequal-length inputs don't throw and don't
// reveal the expected length either.
function secretsMatch(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function setupAdmin(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  // Cheap pre-check purely so an already-configured instance answers fast; the
  // authoritative check is the transaction below, which can't be raced.
  if ((await prisma.user.count()) > 0) {
    return { error: "Setup has already been completed." };
  }

  // Shown again after a refusal, so the form doesn't go back to the suggestion.
  const values = formDataToStringValues(formData, ["currency"]);

  // A server exposed to the network before anyone has registered is claimable
  // by whoever reaches /setup first. Setting SETUP_TOKEN closes that window.
  if (isSetupTokenRequired()) {
    const provided = formData.get("setupToken");
    if (typeof provided !== "string" || !secretsMatch(provided, env.setupToken)) {
      return { error: "Invalid setup token.", values };
    }
  }

  const parsed = setupSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
    currency: formData.get("currency"),
  });
  if (!parsed.success) {
    return { ...issueState(parsed.error), values };
  }

  const selectedModules = formData
    .getAll("modules")
    .filter((value) => typeof value === "string" && isKnownModuleKey(value)) as ModuleKey[];

  // Opt-in: left unticked, the AI assistant stays off (Settings can turn it on later).
  const wantsAssistant = formData.get("assistant") === "on";

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);

  // Re-check inside the write transaction. Two requests arriving together
  // would both pass the check above; only one can commit this.
  try {
    await prisma.$transaction(async (tx) => {
      if ((await tx.user.count()) > 0) {
        throw new SetupAlreadyCompletedError();
      }

      await tx.user.create({
        data: {
          name: parsed.data.name,
          email: parsed.data.email,
          passwordHash,
          role: "ADMIN",
          preferredCurrency: parsed.data.currency,
        },
      });

      await tx.appSetting.create({
        data: { key: "household.currency", value: parsed.data.currency },
      });

      if (selectedModules.length > 0) {
        await tx.moduleEnablement.createMany({
          data: selectedModules.map((key) => ({ key, enabled: true })),
        });
      }

      if (wantsAssistant) {
        await tx.appSetting.create({
          data: { key: ASSISTANT_ENABLED_KEY, value: "true" },
        });
      }
    });
  } catch (error) {
    if (error instanceof SetupAlreadyCompletedError) {
      return { error: "Setup has already been completed." };
    }
    throw error;
  }

  console.log(
    `[security] first-run setup completed, admin account created for ${parsed.data.email}`,
  );

  try {
    await signIn("credentials", {
      email: parsed.data.email,
      password: parsed.data.password,
      // With the assistant ticked, finish by choosing its AI provider.
      redirectTo: wantsAssistant ? "/settings/ai?welcome=assistant" : "/dashboard",
    });
  } catch (error) {
    // #702 — the account exists now; if signing in is refused (e.g. this
    // address hit the sign-in throttle), send them to sign in by hand rather
    // than a server error.
    if (error instanceof AuthError) {
      return { success: "Setup is complete. Sign in with your new account." };
    }
    throw error;
  }

  return null;
}

export async function login(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return { error: "Enter a valid email and password." };
  }

  const totpCodeRaw = formData.get("totpCode");
  const totpCode = typeof totpCodeRaw === "string" ? totpCodeRaw.trim() : "";

  const requestHeaders = await headers();
  const address = clientAddress(requestHeaders);
  // The same keys and counters authorizeCredentials() enforces (#702). This
  // check only gives the form its friendly message without spending a
  // bcrypt compare; authorizeCredentials() does the counting.
  // #341 — re-validated here rather than trusted from the hidden field: it's
  // client-supplied, and an unchecked value would make this an open redirect.
  const redirectTo = safeCallbackPath(
    formData.get("callbackUrl"),
    requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host"),
  );
  const throttle = credentialsThrottle(parsed.data.email, address, totpCode);
  if (throttle) {
    await logSecurityEvent({
      type: "LOGIN_THROTTLED",
      email: parsed.data.email,
      address,
      detail: throttleDetail(throttle),
    });
    const minutes = Math.ceil(throttle.retryAfterSeconds / 60);
    return {
      error: `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`,
      ...(totpCode ? { totpRequired: true } : {}),
    };
  }

  // #939 — straight to the change-password step, so that page has its own
  // address: the proxy's redirect alone would show it under `redirectTo`'s.
  // Only followed after a successful sign-in, so it says nothing to a
  // guesser, and read below the throttle so a refused attempt costs no query.
  const passwordChangeDue = await prisma.user.findUnique({
    where: { email: parsed.data.email },
    select: { mustChangePassword: true },
  });
  const landing = passwordChangeDue?.mustChangePassword ? CHANGE_PASSWORD_PATH : redirectTo;
  try {
    await signIn("credentials", {
      email: parsed.data.email,
      password: parsed.data.password,
      // Omitted (rather than passed as undefined) when empty: signIn() builds
      // a URLSearchParams from this object, which stringifies `undefined` to
      // the literal text "undefined" — a truthy value the server would then
      // try (and fail) to verify as a real code instead of treating it as
      // absent.
      ...(totpCode ? { totpCode } : {}),
      redirectTo: landing,
    });
  } catch (error) {
    // authorizeCredentials() has already counted and logged the failure.
    if (error instanceof CredentialsSignin) {
      if (error.code === "totp_required") return { totpRequired: true };
      if (error.code === "invalid_totp") {
        return {
          totpRequired: true,
          error: "Invalid code. Check your authenticator app or use a recovery code.",
        };
      }
      if (error.code === "throttled") {
        return {
          error: "Too many attempts. Try again later.",
          ...(totpCode ? { totpRequired: true } : {}),
        };
      }
    }
    if (error instanceof AuthError) {
      return { error: "Invalid email or password." };
    }
    // Anything else is the success-path redirect NextAuth throws, or a real
    // fault — neither is a failed credential guess.
    throw error;
  }

  return null;
}

// #453 — a new member starts with the household currency, if the
// preferences select offers it (otherwise the schema default applies).
async function newMemberCurrency(): Promise<string | undefined> {
  const currency = await getHouseholdCurrency();
  return isOfferedCurrency(currency) ? currency : undefined;
}

export async function createUser(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await auth();
  if (session?.user.role !== "ADMIN") {
    return { error: "Only admins can add household members." };
  }

  const smtpOn = await isSmtpConfigured();

  if (!smtpOn) {
    const parsed = createUserWithPasswordSchema.safeParse({
      name: formData.get("name"),
      email: formData.get("email"),
      password: formData.get("password"),
      role: formData.get("role") || "MEMBER",
    });
    if (!parsed.success) {
      return {
        ...issueState(parsed.error),
        values: formDataToStringValues(formData, CREATE_USER_FORM_FIELDS),
      };
    }

    const existing = await prisma.user.findUnique({ where: { email: parsed.data.email } });
    if (existing) {
      return {
        error: "A user with that email already exists.",
        values: formDataToStringValues(formData, CREATE_USER_FORM_FIELDS),
      };
    }

    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    await prisma.user.create({
      data: {
        name: parsed.data.name,
        email: parsed.data.email,
        passwordHash,
        // #939 — the admin knows this password, so the member has to
        // replace it at first sign-in.
        mustChangePassword: true,
        role: parsed.data.role,
        preferredCurrency: await newMemberCurrency(),
      },
    });

    revalidatePath("/settings/users");
    // #944 — no email goes out on this path, so say what to pass on.
    return {
      success: `${parsed.data.name} was added. To sign in they need this site's address, their email address and the temporary password. They'll choose their own password when they first sign in.`,
    };
  }

  const parsed = createUserSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    role: formData.get("role") || "MEMBER",
  });
  if (!parsed.success) {
    return {
      ...issueState(parsed.error),
      values: formDataToStringValues(formData, CREATE_USER_FORM_FIELDS),
    };
  }

  if (!isAppUrlConfigured()) {
    return {
      error:
        "APP_URL isn't set, so the invitation link would point to http://localhost:3000, which the invitee can't reach. Set APP_URL to this app's real address first (see .env.example).",
      values: formDataToStringValues(formData, CREATE_USER_FORM_FIELDS),
    };
  }

  const existing = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (existing) {
    return {
      error: "A user with that email already exists.",
      values: formDataToStringValues(formData, CREATE_USER_FORM_FIELDS),
    };
  }

  // SMTP is configured: the admin never sets a password directly. Generate
  // a random, unusable placeholder hash and send an invitation link instead.
  const placeholderHash = await bcrypt.hash(randomUUID() + randomUUID(), 12);
  const user = await prisma.user.create({
    data: {
      name: parsed.data.name,
      email: parsed.data.email,
      passwordHash: placeholderHash,
      role: parsed.data.role,
      preferredCurrency: await newMemberCurrency(),
    },
  });

  // Only the hash is stored — a leaked database snapshot shouldn't yield
  // working invitation links.
  const token = generateToken();
  await prisma.passwordResetToken.create({
    data: {
      tokenHash: hashToken(token),
      userId: user.id,
      purpose: "INVITE",
      expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
    },
  });

  revalidatePath("/settings/users");
  try {
    await sendInvitationEmail(user.email, buildConfiguredAppUrl(env.appUrl, `/accept-invitation/${token}`)!);
  } catch (error) {
    return {
      error: `${parsed.data.name} was added, but the invitation email failed to send (${
        error instanceof Error ? error.message : "unknown error"
      }). Check your SMTP settings.`,
    };
  }

  return { success: `${parsed.data.name} was invited. An email was sent so they can set up their account.` };
}

export async function deleteUser(userId: string): Promise<ActionState> {
  const session = await auth();
  if (session?.user.role !== "ADMIN") {
    return { error: "Only admins can remove household members." };
  }
  if (session.user.id === userId) {
    return { error: "You can't remove your own account." };
  }

  try {
    if (!(await removeMember(userId, `deleted by ${session.user.id}`))) return { error: "User not found." };
  } catch (error) {
    if (error instanceof LastAdminError) return { error: "At least one admin must remain." };
    throw error;
  }
  revalidatePath("/settings/users");
  return { success: "User removed." };
}

/**
 * #836 — a member deletes their own account. Open to every role, READONLY
 * included: it changes the member's own account, not the household's records.
 */
export async function deleteOwnAccount(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await auth();
  if (!session?.user) return { error: "Not signed in." };

  const parsed = deleteOwnAccountSchema.safeParse({ password: formData.get("password") });
  if (!parsed.success) return { ...issueState(parsed.error) };

  const userId = session.user.id;
  const confirmation = await confirmCurrentPassword(
    userId,
    parsed.data.password,
    await headers(),
    "delete your account",
  );
  if (!confirmation.ok) return { error: confirmation.error };

  try {
    await removeMember(userId, "deleted their own account");
  } catch (error) {
    if (error instanceof LastAdminError) {
      return { error: "You're the only admin. Make someone else an admin first, then delete your account." };
    }
    throw error;
  }

  // Every other device is signed out by the row being gone (the jwt callback
  // in src/lib/auth.ts); this one also drops its cookie.
  await signOut({ redirect: false });
  return { success: "Your account was deleted." };
}

export async function updateMemberRole(
  userId: string,
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await auth();
  if (session?.user.role !== "ADMIN") {
    return { error: "Only admins can change member roles." };
  }
  if (session.user.id === userId) {
    return { error: "You can't change your own role." };
  }

  const parsed = updateMemberRoleSchema.safeParse({ role: formData.get("role") });
  if (!parsed.success) {
    return { ...issueState(parsed.error) };
  }

  // One transaction, so an admin deleting their own account at the same
  // moment can't be the one this check counts on (#836).
  const { role } = parsed.data;
  const result = await prisma.$transaction(async (tx) => {
    const target = await tx.user.findUnique({ where: { id: userId } });
    if (!target) return { error: "User not found." };
    if (target.role === "ADMIN" && role !== "ADMIN" && !(await findOtherAdmin(tx, userId))) {
      return { error: "At least one admin must remain." };
    }
    // A demotion has to take effect immediately, not whenever the target's JWT
    // happens to expire — their token carries the old role until reissued.
    await tx.user.update({
      where: { id: userId },
      data: { role, sessionVersion: { increment: 1 } },
    });
    return { email: target.email };
  });
  if (result.error !== undefined) return { error: result.error };
  await logSecurityEvent({
    type: "ROLE_CHANGED",
    userId,
    email: result.email,
    detail: `role → ${role} (by ${session.user.id})`,
  });
  revalidatePath("/settings/users");
  return { success: "Role updated." };
}

/**
 * #939 — an admin sets a new temporary password for a member or read-only
 * user who can't sign in. The member is signed out everywhere and has to
 * choose their own password at next sign-in; their passkeys and two-factor
 * stay, and their open reset and invitation links stop working. The admin
 * confirms with their own password. Another admin's password is never set here: that is the server's
 * reset-password command (#810).
 */
export async function setMemberPassword(
  userId: string,
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await auth();
  if (session?.user.role !== "ADMIN") {
    return { error: "Only admins can set a member's password." };
  }
  if (typeof userId !== "string" || !userId) return { error: "User not found." };
  if (session.user.id === userId) {
    return { error: "Change your own password in Settings." };
  }

  const parsed = setMemberPasswordSchema.safeParse({
    password: formData.get("password"),
    adminPassword: formData.get("adminPassword"),
  });
  if (!parsed.success) {
    return { ...issueState(parsed.error) };
  }

  // A session alone mustn't be enough to take over a member's account
  // (an unlocked device, a stolen cookie): the same check, throttle and
  // wording as adding a passkey or turning on two-factor.
  const confirmation = await confirmCurrentPassword(
    session.user.id,
    parsed.data.adminPassword,
    await headers(),
    "set a member's password",
  );
  if (!confirmation.ok) return { error: confirmation.error, field: "adminPassword" };

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  // One transaction, so a role change at the same moment can't turn the
  // target into an admin between the check and the write.
  const result = await prisma.$transaction(async (tx) => {
    const target = await tx.user.findUnique({ where: { id: userId } });
    if (!target) return { error: "User not found." };
    if (target.role === "ADMIN") {
      return { error: "An admin's password can't be set here. Use the server's reset-password command." };
    }
    if (isOwnEmail(parsed.data.password, target.email)) {
      return { error: "A password can't be the account's email address." };
    }
    await tx.user.update({
      where: { id: userId },
      data: { passwordHash, mustChangePassword: true, sessionVersion: { increment: 1 } },
    });
    // #375 — signed out everywhere, so push stops on every device too.
    await tx.pushSubscription.deleteMany({ where: { userId } });
    // An open reset or invitation link would otherwise still set a password
    // and clear the marker, undoing this. Only the temporary password works.
    await tx.passwordResetToken.updateMany({
      where: { userId, usedAt: null },
      data: { usedAt: new Date() },
    });
    return { email: target.email, name: target.name };
  });
  if (result.error !== undefined) return { error: result.error };

  await logSecurityEvent({
    type: "PASSWORD_CHANGED",
    userId,
    email: result.email,
    detail: `temporary password set by an admin (${session.user.id})`,
  });
  revalidatePath("/settings/users");
  return {
    success: `${result.name} has a new temporary password. They'll choose their own when they next sign in.`,
  };
}

export async function updateNotificationPreferences(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await auth();
  if (!session?.user) return { error: "Not signed in." };

  await prisma.user.update({
    where: { id: session.user.id },
    data: { emailReminders: formData.get("emailReminders") === "on" },
  });
  revalidatePath("/settings");
  return { success: "Notification preferences saved." };
}

export async function updateUserPreferences(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await auth();
  if (!session?.user) return { error: "Not signed in." };

  const dateFormat = formData.get("dateFormat");
  const preferredCurrency = formData.get("preferredCurrency");
  const timezone = formData.get("timezone");
  const region = formData.get("region");

  if (
    typeof dateFormat !== "string" ||
    !DATE_FORMAT_OPTIONS.includes(dateFormat as (typeof DATE_FORMAT_OPTIONS)[number])
  ) {
    return { error: "Invalid date format." };
  }
  if (!isOfferedCurrency(preferredCurrency)) {
    return { error: "Invalid currency." };
  }
  if (!isUserTimeZoneOption(timezone)) {
    return { error: "Invalid timezone." };
  }
  if (
    typeof region !== "string" ||
    !REGION_OPTIONS.includes(region as (typeof REGION_OPTIONS)[number])
  ) {
    return { error: "Invalid region." };
  }

  await prisma.user.update({
    where: { id: session.user.id },
    data: { dateFormat, preferredCurrency, timezone, region },
  });
  revalidatePath("/settings");
  revalidatePath("/", "layout");
  return { success: "Preferences saved." };
}

export async function changePassword(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  // #939 — the one action a member on a temporary password may use.
  const session = await authIncludingPasswordChangeDue();
  if (!session?.user) return { error: "Not signed in." };

  const parsed = changePasswordSchema.safeParse({
    currentPassword: formData.get("currentPassword"),
    newPassword: formData.get("newPassword"),
  });
  if (!parsed.success) {
    return { ...issueState(parsed.error) };
  }

  const user = await prisma.user.findUnique({ where: { id: session.user.id } });
  if (!user) return { error: "User not found." };

  // #708: counted against the login throttle, like every password check.
  const confirmation = await confirmCurrentPassword(
    user.id,
    parsed.data.currentPassword,
    await headers(),
    "change your password",
  );
  if (!confirmation.ok) {
    return { error: confirmation.status === 403 ? "Current password is incorrect." : confirmation.error };
  }

  if (isOwnEmail(parsed.data.newPassword, user.email)) {
    return { error: OWN_EMAIL_PASSWORD_MESSAGE, field: "newPassword" };
  }

  // #939 — the admin who chose the temporary password still knows it.
  if (user.mustChangePassword && parsed.data.newPassword === parsed.data.currentPassword) {
    return { error: "Choose a password that's different from the temporary one.", field: "newPassword" };
  }

  const passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
  // Bumping sessionVersion invalidates every JWT issued for this account —
  // the point being that a password change kicks out anyone who had the old
  // one. That necessarily includes this session, so sign out and send the
  // user back to /login rather than leaving them on a page whose session
  // silently stopped working.
  // #375 — and stops every device's push: a browser left signed in
  // elsewhere would otherwise keep showing this member's Reminders. Each
  // device turns it on again after signing in.
  await prisma.$transaction([
    prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, mustChangePassword: false, sessionVersion: { increment: 1 } },
    }),
    prisma.pushSubscription.deleteMany({ where: { userId: user.id } }),
  ]);
  await logSecurityEvent({ type: "PASSWORD_CHANGED", userId: user.id, email: user.email });

  // Unlike a reset, a signed-in change proves the old password, so passkeys
  // stay (#703). Say so on the login page, so they aren't a surprise.
  const passkeys = await prisma.passkeyCredential.count({ where: { userId: user.id } });
  await signOut({ redirectTo: passkeys > 0 ? "/login?passwordChanged=1&passkeysKept=1" : "/login?passwordChanged=1" });
  return { success: "Password updated." };
}

export async function disableTotp(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const session = await auth();
  if (!session?.user) return { error: "Not signed in." };

  const password = formData.get("password");
  if (typeof password !== "string" || password.length === 0) {
    return { error: "Enter your password to confirm." };
  }

  const user = await prisma.user.findUnique({ where: { id: session.user.id } });
  if (!user) return { error: "User not found." };

  // #708: counted against the login throttle, like every password check.
  const confirmation = await confirmCurrentPassword(
    user.id,
    password,
    await headers(),
    "turn off two-factor authentication",
  );
  if (!confirmation.ok) return { error: confirmation.error };

  await prisma.user.update({
    where: { id: user.id },
    data: { totpSecret: null, totpEnabled: false, totpRecoveryCodes: null, totpLastUsedStep: null },
  });
  await logSecurityEvent({ type: "TOTP_DISABLED", userId: user.id, email: user.email });

  revalidatePath("/settings");
  return { success: "Two-factor authentication disabled." };
}

const GENERIC_RESET_MESSAGE = "If that email exists, we've sent a password reset link.";

// Anyone can ask for a reset without signing in, so these rows share one
// budget across all addresses (passwordResetLog); past it, one row says
// logging is paused. A failed send is always logged: it needs a real account
// and is capped by the per-email send limit.
async function logResetRequest(email: string, address: string, detail: string, userId?: string) {
  if (!checkRateLimit("passwordResetLog", "all").allowed) return;
  consumeRateLimit("passwordResetLog", "all");
  const paused = !checkRateLimit("passwordResetLog", "all").allowed;
  await logSecurityEvent({
    type: "PASSWORD_RESET_REQUESTED",
    email: paused ? undefined : email,
    address,
    userId: paused ? undefined : userId,
    detail: paused
      ? `Too many reset requests; logging them is paused for up to ${Math.ceil(RATE_LIMITS.passwordResetLog.windowMs / 60_000)} minutes`
      : detail,
  });
}

/**
 * Counts a reset request against its email's cap and, when the address is
 * known, its address's. "refused" when either is already used up; otherwise
 * which one this request just used up ("email" or "address"), or null.
 */
function resetThrottle(email: string, address: string): "refused" | "email" | "address" | null {
  const byEmail = consumeRateLimit("passwordReset", `email:${email}`);
  const byAddress = isKnownAddress(address) ? consumeRateLimit("passwordReset", address) : null;
  if (!byEmail.allowed || (byAddress && !byAddress.allowed)) return "refused";
  if (byEmail.remaining === 0) return "email";
  if (byAddress?.remaining === 0) return "address";
  return null;
}

export async function requestPasswordReset(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = forgotPasswordSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) {
    return { ...issueState(parsed.error) };
  }

  // Capped per email, so rotating addresses can't flood one inbox, and also
  // per address where the address is known, which bounds enumeration and the
  // mail one client can make the app send. Without TRUST_PROXY every client
  // shares one address, so a per-address cap there would let anyone use up
  // everyone's resets; only the per-email cap applies (#708).
  const address = clientAddress(await headers());
  const refusedBy = resetThrottle(parsed.data.email, address);
  if (refusedBy === "refused") {
    // Same generic response as the success path: whether the throttle fired
    // must not reveal that the account exists. Not logged: the request that
    // used up the last slot already said so.
    return { success: GENERIC_RESET_MESSAGE };
  }
  if (refusedBy) {
    await logResetRequest(
      parsed.data.email,
      address,
      `Throttled: this ${refusedBy} has used its reset requests for the hour; further ones are refused`,
    );
  }

  const user = await prisma.user.findUnique({ where: { email: parsed.data.email } });
  if (!user) {
    await logResetRequest(parsed.data.email, address, "No account with this email; nothing sent");
    return { success: GENERIC_RESET_MESSAGE };
  }
  // The forgot-password page hides its form without SMTP, but the action can
  // still be posted (a page loaded before SMTP was removed).
  if (!(await isSmtpConfigured())) {
    await logResetRequest(user.email, address, "SMTP is not configured; nothing sent", user.id);
    return { success: GENERIC_RESET_MESSAGE };
  }
  // Without APP_URL the link would point at http://localhost:3000, which
  // opens nothing on the user's own device (#227, #773). The page hides its
  // form then too.
  if (!isAppUrlConfigured()) {
    await logResetRequest(user.email, address, "APP_URL is not set; nothing sent", user.id);
    return { success: GENERIC_RESET_MESSAGE };
  }

  const token = generateToken();
  await prisma.passwordResetToken.create({
    data: {
      tokenHash: hashToken(token),
      userId: user.id,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });
  // APP_URL is set (checked above), so this always builds.
  const resetUrl = buildConfiguredAppUrl(env.appUrl, `/reset-password/${token}`)!;
  try {
    await sendPasswordResetEmail(user.email, resetUrl);
    await logResetRequest(user.email, address, "Reset email handed to the SMTP server", user.id);
  } catch (error) {
    // The response stays identical whether or not the account exists, so the
    // failure is only visible to admins: in Settings > Security and the
    // server log.
    const reason = error instanceof Error ? error.message : "unknown error";
    console.error("[auth] password reset email failed:", reason);
    await logSecurityEvent({
      type: "PASSWORD_RESET_EMAIL_FAILED",
      userId: user.id,
      email: user.email,
      address,
      detail: reason.slice(0, 500),
    });
  }

  return { success: GENERIC_RESET_MESSAGE };
}

/**
 * Spends a one-time reset or invitation token and sets the password with it,
 * signing out every existing session. The token is claimed with a
 * conditional write first, so two requests racing on one link can't both
 * set a password: false means someone else used it, or it expired, after it
 * was checked.
 */
async function setPasswordWithToken(
  token: { id: string; userId: string },
  passwordHash: string,
  now: Date = new Date(),
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: token.id, usedAt: null, expiresAt: { gte: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) return false;
    await tx.user.update({
      where: { id: token.userId },
      // #939 — a password set by link is the member's own.
      data: { passwordHash, mustChangePassword: false, sessionVersion: { increment: 1 } },
    });
    // #375 — a reset is for a lost or stolen password: stop push on every
    // device that was signed in with it. Invitations share this path; a new
    // member has no devices yet, so it deletes nothing there.
    await tx.pushSubscription.deleteMany({ where: { userId: token.userId } });
    // #703 — and remove its passkeys: one added from a hijacked
    // session would otherwise keep signing in after the reset. The member
    // adds them again once signed in. A new member has none yet.
    await tx.passkeyCredential.deleteMany({ where: { userId: token.userId } });
    await tx.passwordResetToken.updateMany({
      where: { userId: token.userId, usedAt: null },
      data: { usedAt: now },
    });
    return true;
  });
}

// #944 — a link's holder choosing their own email address as the password.
async function isOwnEmailPassword(userId: string, password: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  return user ? isOwnEmail(password, user.email) : false;
}

export async function resetPassword(
  token: string,
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = resetPasswordSchema.safeParse({ password: formData.get("password") });
  if (!parsed.success) {
    return { ...issueState(parsed.error) };
  }

  const resetToken = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(token) },
  });
  if (
    !resetToken ||
    !isUsableOneTimeToken({
      purpose: resetToken.purpose,
      expectedPurpose: "RESET",
      usedAt: resetToken.usedAt,
      expiresAt: resetToken.expiresAt,
    })
  ) {
    return { error: "This reset link is invalid or has expired." };
  }
  if (await isOwnEmailPassword(resetToken.userId, parsed.data.password)) {
    return { error: OWN_EMAIL_PASSWORD_MESSAGE };
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  if (!(await setPasswordWithToken(resetToken, passwordHash))) {
    return { error: "This reset link is invalid or has expired." };
  }
  await logSecurityEvent({
    type: "PASSWORD_RESET_COMPLETED",
    userId: resetToken.userId,
    detail: "Signed out everywhere; push devices and passkeys removed",
  });

  // A reset ends here and sends the person to the login page to sign in
  // with the new password (ResetPasswordForm's "Continue to sign in"). It
  // doesn't sign them in itself: a reset link is something an email inbox
  // hands out, so signing in stays a separate, deliberate step, and with
  // two-factor on that step still asks for the code. Earlier sessions were
  // signed out above.
  return { success: "Password updated. You can now sign in." };
}

/**
 * Signs a newly invited member in with the password they just set and
 * redirects (signIn throws Next's redirect), or returns `fallback` for the
 * "now sign in" path
 * when the account has two-factor on or the sign-in doesn't go through.
 */
async function signInAfterPasswordSet(
  userId: string,
  password: string,
  redirectTo: string,
  fallback: string,
): Promise<ActionState> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, totpEnabled: true },
  });
  if (!user || user.totpEnabled) return { success: fallback };
  try {
    await signIn("credentials", { email: user.email, password, redirectTo });
  } catch (error) {
    if (error instanceof AuthError) return { success: fallback };
    throw error;
  }
  return { success: fallback };
}

export async function acceptInvitation(
  token: string,
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const parsed = resetPasswordSchema.safeParse({ password: formData.get("password") });
  if (!parsed.success) {
    return { ...issueState(parsed.error) };
  }

  const inviteToken = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(token) },
  });
  if (
    !inviteToken ||
    !isUsableOneTimeToken({
      purpose: inviteToken.purpose,
      expectedPurpose: "INVITE",
      usedAt: inviteToken.usedAt,
      expiresAt: inviteToken.expiresAt,
    })
  ) {
    return { error: "This invitation link is invalid or has expired." };
  }
  if (await isOwnEmailPassword(inviteToken.userId, parsed.data.password)) {
    return { error: OWN_EMAIL_PASSWORD_MESSAGE };
  }

  const passwordHash = await bcrypt.hash(parsed.data.password, 12);
  if (!(await setPasswordWithToken(inviteToken, passwordHash))) {
    return { error: "This invitation link is invalid or has expired." };
  }

  // #372 — land the new member on Upcoming, signed in, with a one-time
  // welcome that says what their role allows.
  return signInAfterPasswordSet(inviteToken.userId, parsed.data.password, "/calendar?welcome=1", "Password set. You can now sign in.");
}

// The caller (SignOutButton) does a full page load to /login afterwards, so
// no client-side router cache of the signed-out user's pages survives.
export async function logout(pushEndpoint?: string) {
  const session = await authIncludingPasswordChangeDue();
  // #375 — drop this device's push subscription with the session, so the
  // next person on it doesn't get this member's Reminders. Best effort: it
  // must never stop the sign-out itself.
  const parsed = pushEndpointSchema.safeParse({ endpoint: pushEndpoint });
  if (parsed.success && session?.user?.id) {
    try {
      await prisma.pushSubscription.deleteMany({ where: { endpoint: parsed.data.endpoint, userId: session.user.id } });
    } catch (error) {
      console.error("[logout] couldn't drop this device's push subscription:", error);
    }
  }
  // #1013 — end the session on the server before the cookie goes, so a copy
  // of the cookie, or one put back by an answer that arrives late, is
  // refused. Not best effort: if this fails the member is still signed in,
  // and SignOutButton tells them so.
  if (session?.user?.id) await endSession(session.user.id, session.sessionId);
  await signOut({ redirect: false });
}
