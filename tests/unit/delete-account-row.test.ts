// #836 — what the "Delete my account" row on My account says to each member.
import bcrypt from "bcryptjs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import { generateToken, hashToken } from "@/lib/crypto";
import { __clearAllRateLimits } from "@/lib/rateLimit";

const { session } = vi.hoisted(() => ({ session: { userId: "" } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/settings", useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()), cookies: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => ({ user: { id: session.userId, role: "MEMBER" } })),
  signIn: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {}, CredentialsSignin: class CredentialsSignin extends Error {} }));

const db = setupTestDb();
const { setAppSetting } = await import("@/lib/appSettings");
const { deleteOwnAccount, resetPassword } = await import("@/lib/actions/auth");
const { default: SettingsPage } = await import("@/app/(app)/settings/page");

const PASSWORD_FIELD = 'id="deleteAccountPassword"';
const NEW_PASSWORD = "a-brand-new-password-2";

function form(entries: Record<string, string>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(entries)) fd.set(key, value);
  return fd;
}

/** The row's own markup, from its id to the end of the list. */
async function row() {
  const html = renderToStaticMarkup(await SettingsPage());
  return html.slice(html.indexOf('id="delete-account"')).replaceAll("&#x27;", "'");
}

const addToken = (purpose: "INVITE" | "RESET", token = generateToken()) =>
  db.prisma.passwordResetToken.create({
    data: { userId: session.userId, purpose, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 60_000) },
  });

async function configureEmail() {
  vi.stubEnv("APP_URL", "https://hearth.example.test");
  await setAppSetting("smtp.host", "smtp.example.test");
  await setAppSetting("smtp.user", "hearth");
}

beforeEach(async () => {
  __clearAllRateLimits();
  await createTestUser({ role: "ADMIN" });
  session.userId = (await createTestUser()).id;
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the Delete my account row", () => {
  it("asks a member with a password for it, and warns about unsynced changes on any device", async () => {
    const html = await row();
    expect(html).toContain(PASSWORD_FIELD);
    expect(html).toContain("on any device");
    expect(html).toContain("a former member");
    expect(html.replace(/\s+/g, " ")).toContain("keeps your email address for 90 days");
  });

  it("sends a GitHub member who never set a password to Forgot password", async () => {
    await configureEmail();
    await addToken("INVITE");
    const html = await row();
    expect(html).toContain("You sign in without a password");
    expect(html).toContain('href="/forgot-password"');
    expect(html).not.toContain(PASSWORD_FIELD);
  });

  it("sends them to an admin when no reset email can be sent", async () => {
    await addToken("INVITE");
    const html = await row();
    expect(html).toContain("Ask an admin.");
    expect(html).not.toContain('href="/forgot-password"');
    expect(html).not.toContain(PASSWORD_FIELD);
  });

  it("offers the form once the reset link has set a password, which then deletes the account", async () => {
    await configureEmail();
    await addToken("INVITE");
    const token = generateToken();
    await addToken("RESET", token);
    await resetPassword(token, null, form({ password: NEW_PASSWORD }));
    const { passwordHash } = await db.prisma.user.findUniqueOrThrow({ where: { id: session.userId } });
    expect(await bcrypt.compare(NEW_PASSWORD, passwordHash)).toBe(true);

    expect(await row()).toContain(PASSWORD_FIELD);
    expect(await deleteOwnAccount(null, form({ password: NEW_PASSWORD }))).toEqual({ success: "Your account was deleted." });
    expect(await db.prisma.user.count({ where: { id: session.userId } })).toBe(0);
  });
});
