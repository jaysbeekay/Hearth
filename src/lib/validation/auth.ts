import { z } from "zod";
import {
  COMMON_PASSWORD_MESSAGE,
  OWN_EMAIL_PASSWORD_MESSAGE,
  isCommonPassword,
  isOwnEmail,
} from "@/lib/commonPasswords";
import { offeredCurrencySchema } from "@/lib/currencyCodes";

// #944 — every new password goes through this, so the common ones are refused
// in one place. The length rule comes first and stops there, so a short
// password is told it is short.
export const passwordSchema = z
  .string()
  .min(8, { error: "Password must be at least 8 characters", abort: true })
  .refine((password) => !isCommonPassword(password), COMMON_PASSWORD_MESSAGE);

// #944 — for the forms that carry the email address beside the new password.
// The others (change, reset, invitation) check it in the action, once they
// know whose password it is.
function refuseOwnEmail(value: { email: string; password: string }, ctx: z.RefinementCtx) {
  if (isOwnEmail(value.password, value.email)) {
    ctx.addIssue({ code: "custom", path: ["password"], message: OWN_EMAIL_PASSWORD_MESSAGE });
  }
}

export const setupSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  email: z.string().trim().toLowerCase().max(254, "Enter a valid email address").email("Enter a valid email address"),
  password: passwordSchema,
  // #808 — never assumed: an absent or empty value is refused.
  currency: z.string({ error: "Choose a currency." }).min(1, "Choose a currency.").pipe(offeredCurrencySchema),
}).superRefine(refuseOwnEmail);

export const createUserSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  email: z.string().trim().toLowerCase().max(254, "Enter a valid email address").email("Enter a valid email address"),
  role: z.enum(["ADMIN", "MEMBER", "READONLY"]).default("MEMBER"),
});

// Used only when SMTP isn't configured and the admin must set the initial
// password directly, since there's no way to deliver an invitation link.
export const createUserWithPasswordSchema = createUserSchema.extend({
  password: passwordSchema,
}).superRefine(refuseOwnEmail);

// #939 — the temporary password an admin sets for a locked-out member.
// The admin's own password is asked for again, as for adding a passkey.
const ADMIN_PASSWORD_REQUIRED = "Enter your own password.";
export const setMemberPasswordSchema = z.object({
  password: passwordSchema,
  adminPassword: z
    .string({ error: ADMIN_PASSWORD_REQUIRED })
    .min(1, ADMIN_PASSWORD_REQUIRED)
    .max(1024, ADMIN_PASSWORD_REQUIRED),
});

export const updateMemberRoleSchema = z.object({
  role: z.enum(["ADMIN", "MEMBER", "READONLY"]),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().max(254, "Enter a valid email address").email(),
  password: z.string().min(1),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: passwordSchema,
});

// #836 — deleting your own account asks for the password again.
const DELETE_ACCOUNT_PASSWORD_REQUIRED = "Enter your password to delete your account.";
export const deleteOwnAccountSchema = z.object({
  password: z
    .string({ error: DELETE_ACCOUNT_PASSWORD_REQUIRED })
    .min(1, DELETE_ACCOUNT_PASSWORD_REQUIRED)
    .max(1024, DELETE_ACCOUNT_PASSWORD_REQUIRED),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().max(254, "Enter a valid email address").email("Enter a valid email address"),
});

export const resetPasswordSchema = z.object({
  password: passwordSchema,
});

// #703 — adding a passkey asks for the account password again.
export const PASSKEY_PASSWORD_REQUIRED = "Enter your password to add a passkey.";
export const passkeyRegisterOptionsSchema = z.object({
  password: z.string().min(1, PASSKEY_PASSWORD_REQUIRED).max(1024, PASSKEY_PASSWORD_REQUIRED),
});

export const TOTP_PASSWORD_REQUIRED = "Enter your password to turn on two-factor authentication.";
export const totpVerifySetupSchema = z.object({
  secret: z.string().min(1).max(256),
  code: z.string().min(1).max(32),
  password: z.string().min(1, TOTP_PASSWORD_REQUIRED).max(1024, TOTP_PASSWORD_REQUIRED),
});
