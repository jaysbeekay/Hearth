import { describe, expect, it } from "vitest";
import { COMMON_PASSWORDS, isCommonPassword, isOwnEmail } from "@/lib/commonPasswords";
import {
  changePasswordSchema,
  createUserWithPasswordSchema,
  passwordSchema,
  resetPasswordSchema,
  setupSchema,
} from "@/lib/validation/auth";

const TOO_COMMON = "That password is too common. Choose one that's harder to guess.";
const OWN_EMAIL = "Your password can't be your email address.";

function firstMessage(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.success ? null : result.error?.issues[0]?.message;
}

describe("common passwords (#944)", () => {
  it("lists about a hundred passwords, each long enough to pass the length rule", () => {
    expect(COMMON_PASSWORDS.size).toBeGreaterThanOrEqual(95);
    for (const password of COMMON_PASSWORDS) {
      expect(password.length, password).toBeGreaterThanOrEqual(8);
      expect(password, password).toBe(password.toLowerCase());
    }
  });

  it("matches whatever the capitals or spaces around it", () => {
    expect(isCommonPassword("password123")).toBe(true);
    expect(isCommonPassword("PassWord123")).toBe(true);
    expect(isCommonPassword("QWERTYUIOP")).toBe(true);
    expect(isCommonPassword(" Password123 ")).toBe(true);
    expect(isCommonPassword("correct horse battery")).toBe(false);
  });

  it("refuses a common password wherever a new password is chosen", () => {
    expect(firstMessage(passwordSchema.safeParse("iloveyou1"))).toBe(TOO_COMMON);
    expect(firstMessage(resetPasswordSchema.safeParse({ password: "12345678" }))).toBe(TOO_COMMON);
    expect(
      firstMessage(changePasswordSchema.safeParse({ currentPassword: "anything", newPassword: "Password1" })),
    ).toBe(TOO_COMMON);
    expect(
      firstMessage(
        setupSchema.safeParse({ name: "A", email: "a@example.com", password: "qwerty123", currency: "AUD" }),
      ),
    ).toBe(TOO_COMMON);
    expect(
      firstMessage(
        createUserWithPasswordSchema.safeParse({ name: "A", email: "a@example.com", password: "1q2w3e4r" }),
      ),
    ).toBe(TOO_COMMON);
  });

  it("still says a short password is short, not common", () => {
    expect(firstMessage(passwordSchema.safeParse("qwerty"))).toBe("Password must be at least 8 characters");
  });

  it("leaves the current password alone: a common one can still be replaced", () => {
    expect(
      changePasswordSchema.safeParse({ currentPassword: "password", newPassword: "a much better one" }).success,
    ).toBe(true);
  });

  it("knows an email address used as its own password", () => {
    expect(isOwnEmail("riley@example.com", "riley@example.com")).toBe(true);
    expect(isOwnEmail(" Riley@Example.com ", "riley@example.com")).toBe(true);
    expect(isOwnEmail("riley@example.com1", "riley@example.com")).toBe(false);
  });

  it("refuses the email address as the password at setup and when adding a member", () => {
    expect(
      firstMessage(
        setupSchema.safeParse({ name: "A", email: "Jo@Example.com", password: "jo@example.com", currency: "AUD" }),
      ),
    ).toBe(OWN_EMAIL);
    const added = createUserWithPasswordSchema.safeParse({
      name: "A",
      email: "jo@example.com",
      password: "JO@example.com",
    });
    expect(firstMessage(added)).toBe(OWN_EMAIL);
    expect(added.success ? null : added.error.issues[0].path).toEqual(["password"]);
  });

  it("accepts an ordinary password", () => {
    expect(
      setupSchema.safeParse({ name: "A", email: "jo@example.com", password: "tidy-lamp-orbit", currency: "AUD" })
        .success,
    ).toBe(true);
  });
});
