import { z } from "zod";
import { offeredCurrencySchema } from "@/lib/currencyCodes";

export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters");

export const setupSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  email: z.string().trim().toLowerCase().max(254, "Enter a valid email address").email("Enter a valid email address"),
  password: passwordSchema,
  // #808 — never assumed: an absent or empty value is refused.
  currency: z.string({ error: "Choose a currency." }).min(1, "Choose a currency.").pipe(offeredCurrencySchema),
});

export const createUserSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  email: z.string().trim().toLowerCase().max(254, "Enter a valid email address").email("Enter a valid email address"),
  role: z.enum(["ADMIN", "MEMBER", "READONLY"]).default("MEMBER"),
});

// Used only when SMTP isn't configured and the admin must set the initial
// password directly, since there's no way to deliver an invitation link.
export const createUserWithPasswordSchema = createUserSchema.extend({
  password: passwordSchema,
});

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
