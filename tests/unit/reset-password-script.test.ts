// #810 — scripts/reset-password.mjs is plain JavaScript that writes to the
// database itself, so these run the real script against a migrated database
// and finish the reset through the app.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import bcrypt from "bcryptjs";
import { createClient } from "@libsql/client";
import { describe, expect, it, vi } from "vitest";
import { createTestUser, setupTestDb } from "../helpers/testDb";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next-auth", () => ({ AuthError: class extends Error {}, CredentialsSignin: class extends Error {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));

import { resetPassword } from "@/lib/actions/auth";

const db = setupTestDb();
const SCRIPT = path.resolve(__dirname, "../../scripts/reset-password.mjs");
const run = promisify(execFile);

async function script(args: string[], env: Record<string, string> = {}) {
  const childEnv = { ...process.env, APP_URL: "", RENDER_EXTERNAL_URL: "", ...env };
  try {
    return { code: 0, ...(await run(process.execPath, [SCRIPT, ...args], { env: childEnv })) };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
}

function tokenIn(output: string): string {
  const token = /\/reset-password\/([\w-]+)/.exec(output)?.[1];
  if (!token) throw new Error(`No reset link in: ${output}`);
  return token;
}

function newPassword(password: string) {
  const form = new FormData();
  form.set("password", password);
  return form;
}

const useToken = (token: string, password: string) => resetPassword(token, null, newPassword(password));

describe("reset-password script (#810)", () => {
  it("prints a link the app accepts once, for any role", async () => {
    const user = await createTestUser({ email: "member@example.test", role: "MEMBER" });
    const { code, stdout, stderr } = await script(["Member@Example.test"]);
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });

    const token = tokenIn(stdout);
    expect(await useToken(token, "a new password")).toHaveProperty("success");
    const after = await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(await bcrypt.compare("a new password", after.passwordHash)).toBe(true);
    expect(await useToken(token, "another password")).toHaveProperty("error");
  });

  it("expires in 30 minutes, cancels earlier reset links only, and is logged", async () => {
    const user = await createTestUser({ email: "a@example.test", role: "ADMIN" });
    const invite = await db.prisma.passwordResetToken.create({
      data: { tokenHash: "invite", userId: user.id, purpose: "INVITE", expiresAt: new Date(Date.now() + 60_000) },
    });
    const first = tokenIn((await script([user.email])).stdout);
    const second = tokenIn((await script([user.email])).stdout);
    expect(await useToken(first, "a new password")).toHaveProperty("error");

    const live = await db.prisma.passwordResetToken.findMany({ where: { usedAt: null, purpose: "RESET" } });
    expect(live).toHaveLength(1);
    const minutes = (live[0].expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(29);
    expect(minutes).toBeLessThanOrEqual(30);
    // Only the hash is stored.
    expect(live[0].tokenHash).not.toContain(second);
    expect((await db.prisma.passwordResetToken.findUniqueOrThrow({ where: { id: invite.id } })).usedAt).toBeNull();

    const events = await db.prisma.securityEventLog.findMany();
    expect(events.map((e) => [e.type, e.userId, e.email])).toEqual([
      ["PASSWORD_RESET_LINK_CREATED", user.id, user.email],
      ["PASSWORD_RESET_LINK_CREATED", user.id, user.email],
    ]);
    expect(JSON.stringify(events)).not.toContain(second);
  });

  it("refuses an expired link", async () => {
    const user = await createTestUser();
    const token = tokenIn((await script([user.email])).stdout);
    const expired = await db.prisma.passwordResetToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(expired.count).toBe(1);
    expect(await useToken(token, "a new password")).toHaveProperty("error");
  });

  it("leaves two-factor on unless asked, and says so", async () => {
    const user = await createTestUser();
    const totp = { totpEnabled: true, totpSecret: "secret", totpRecoveryCodes: "[]", totpLastUsedStep: 5 };
    await db.prisma.user.update({ where: { id: user.id }, data: totp });

    expect((await script([user.email])).stdout).toContain("Two-factor authentication is on");
    expect(await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject(totp);

    expect((await script([user.email, "--disable-2fa"])).stdout).toContain("was on and is now off");
    expect(await db.prisma.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      totpEnabled: false,
      totpSecret: null,
      totpRecoveryCodes: null,
      totpLastUsedStep: null,
    });
    expect(await db.prisma.securityEventLog.count({ where: { type: "TOTP_DISABLED" } })).toBe(1);

    expect((await script([user.email])).stdout).toContain("Two-factor authentication is off");
  });

  it("uses APP_URL only when other devices could open it", async () => {
    const { email } = await createTestUser();
    const link = async (env: Record<string, string>) => (await script([email], env)).stdout;
    expect(await link({ APP_URL: "https://hearth.example.com/" })).toContain("  https://hearth.example.com/reset-password/");
    expect(await link({ RENDER_EXTERNAL_URL: "https://x.onrender.com" })).toContain("  https://x.onrender.com/reset-password/");
    for (const APP_URL of ["", "http://localhost:3000", "http://127.0.0.1:3000", "not a url"]) {
      const output = await link({ APP_URL });
      expect(output, APP_URL).toContain("Open this on your Hearth address");
      expect(output, APP_URL).toContain("\n  /reset-password/");
    }
  });

  it("lists only the admins without an email, and for an unknown one", async () => {
    await createTestUser({ email: "admin@example.test", role: "ADMIN" });
    await createTestUser({ email: "other@example.test", role: "MEMBER" });
    const listed = await script([]);
    expect(listed.code).toBe(0);
    expect(listed.stdout).toContain("admin@example.test");
    expect(listed.stdout).not.toContain("other@example.test");

    const unknown = await script(["nobody@example.test"]);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain("No account uses nobody@example.test");
    expect(await db.prisma.passwordResetToken.count()).toBe(0);
    expect(await db.prisma.securityEventLog.count()).toBe(0);
  });

  it("waits for the running server to finish a write", async () => {
    const { email } = await createTestUser();
    const server = createClient({ url: db.databaseUrl });
    const write = await server.transaction("write");
    const running = script([email]);
    try {
      const early = await Promise.race([running, new Promise((resolve) => setTimeout(resolve, 1000, "waiting"))]);
      expect(early).toBe("waiting");
    } finally {
      await write.rollback();
      server.close();
    }
    expect((await running).code).toBe(0);
  });

  it("explains a database it can't open", async () => {
    const folder = path.join(db.uploadsDir, "..", "folder.db");
    mkdirSync(folder);
    const result = await script([], { DATABASE_URL: `file:${folder}` });
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/^Couldn't finish: .*\nRun this as the user Hearth runs as/);
  });

  it("refuses bad arguments and never creates a database", async () => {
    expect((await script(["a@example.test", "--disable-2FA"])).code).toBe(1);
    expect((await script(["a@example.test", "b@example.test"])).code).toBe(1);
    expect((await script(["--disable-2fa"])).code).toBe(1);
    const missing = path.join(db.uploadsDir, "..", "missing.db");
    const result = await script([], { DATABASE_URL: `file:${missing}` });
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("No Hearth database at");
    expect(existsSync(missing)).toBe(false);
  });
});
