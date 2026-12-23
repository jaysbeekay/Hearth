// #819 — My account doesn't say "Email on" when the server can't send email.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestUser, setupTestDb } from "../helpers/testDb";

const { session } = vi.hoisted(() => ({ session: { userId: "" } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/settings", useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()), cookies: vi.fn() }));
vi.mock("@/lib/auth", () => ({
  auth: vi.fn(async () => ({ user: { id: session.userId, role: "ADMIN" } })),
  signIn: vi.fn(),
  signOut: vi.fn(),
}));
vi.mock("next-auth", () => ({ AuthError: class AuthError extends Error {}, CredentialsSignin: class CredentialsSignin extends Error {} }));

const db = setupTestDb();
const { setAppSetting } = await import("@/lib/appSettings");
const { default: SettingsPage } = await import("@/app/(app)/settings/page");

beforeEach(async () => {
  session.userId = (await createTestUser({ role: "ADMIN" })).id;
});

async function configureEmail() {
  await setAppSetting("smtp.host", "smtp.example.test");
  await setAppSetting("smtp.user", "hearth");
}

/** The Notifications row's summary, e.g. "Email on · 0 devices". */
async function summary() {
  return /Email [a-z ]+ · \d+ devices?/.exec(renderToStaticMarkup(await SettingsPage()))?.[0];
}

describe("My account's Notifications summary", () => {
  it("says email isn't set up, whatever the member chose", async () => {
    expect(await summary()).toBe("Email not set up · 0 devices");
  });

  it("says whether the member gets email once the server can send it", async () => {
    await configureEmail();
    expect(await summary()).toBe("Email on · 0 devices");
    await db.prisma.user.update({ where: { id: session.userId }, data: { emailReminders: false } });
    expect(await summary()).toBe("Email off · 0 devices");
  });
});
