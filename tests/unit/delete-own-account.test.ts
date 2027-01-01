import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import { __clearAllRateLimits, RATE_LIMITS } from "@/lib/rateLimit";
import { auth, signOut } from "@/lib/auth";
import { syncLegacyInventory, syncLegacyProduct } from "@/lib/items/syncLegacyItem";
import { CREATED_BY_TABLES, LastAdminError, removeMember, SHOWS_CREATOR } from "@/lib/removeMember";

// #836 — a member deletes their own account: what goes, what stays, and who
// is refused. Admin removal (deleteUser) shares the same code.
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({ headers: vi.fn(async () => new Headers()) }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));
vi.mock("next-auth", () => ({
  AuthError: class AuthError extends Error {},
  CredentialsSignin: class CredentialsSignin extends Error {},
}));
const { deleteOwnAccount, deleteUser, updateMemberRole } = await import("@/lib/actions/auth");

const db = setupTestDb();
const PASSWORD = "the-members-password-1";
const passwordHash = bcrypt.hashSync(PASSWORD, 4);
const LAST_ADMIN = "You're the only admin. Make someone else an admin first, then delete your account.";
const OLD = new Date("2026-01-02T03:04:05.000Z");

type Role = "ADMIN" | "MEMBER" | "READONLY";

async function member(role: Role, name?: string) {
  const user = await createTestUser({ role, name });
  return db.prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
}

const signInAs = (user: { id: string; role: Role }) =>
  vi.mocked(auth).mockResolvedValueOnce({ user: { id: user.id, role: user.role }, expires: "" } as never);

function form(entries: Record<string, string>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(entries)) fd.set(key, value);
  return fd;
}

const deleteAs = (user: { id: string; role: Role }, password = PASSWORD) => {
  signInAs(user);
  return deleteOwnAccount(null, form({ password }));
};

const exists = async (id: string) => (await db.prisma.user.count({ where: { id } })) === 1;

/** One record in every table that names the member as its creator. */
async function addRecords(createdById: string) {
  const by = { createdById, updatedAt: OLD };
  const contract = await db.prisma.contract.create({
    data: { ...by, title: "Power", provider: "Acme", category: "HOME_INSURANCE", updatedById: createdById, snoozedById: createdById },
  });
  await db.prisma.contract.create({ data: { ...by, title: "Trashed", provider: "Acme", category: "HOME_INSURANCE", deletedAt: OLD } });
  await db.prisma.product.create({ data: { ...by, description: "Kettle", purchaseDate: OLD } });
  await db.prisma.trip.create({ data: { ...by, title: "Lisbon" } });
  await db.prisma.property.create({ data: { ...by, label: "Home" } });
  await db.prisma.vehicle.create({ data: { ...by, label: "Car" } });
  await db.prisma.inventoryItem.create({ data: { ...by, label: "Drill" } });
  await db.prisma.portfolio.create({ data: { ...by, name: "Shares" } });
  await db.prisma.webhookEndpoint.create({ data: { createdById, name: "Hook", url: "https://example.test/hook", secret: "x" } });
  await db.prisma.item.create({ data: { ...by, description: "Kettle" } });
  return contract.id;
}

async function rowsCreatedBy(userId: string) {
  const counts: Record<string, number> = {};
  for (const table of CREATED_BY_TABLES) {
    const [row] = await db.prisma.$queryRawUnsafe<{ n: number | bigint }[]>(
      `SELECT COUNT(*) AS n FROM "${table}" WHERE "createdById" = ?`,
      userId,
    );
    counts[table] = Number(row.n);
  }
  return counts;
}

async function addPrivateData(userId: string) {
  const { prisma } = db;
  const expiresAt = new Date(Date.now() + 60_000);
  await prisma.passkeyCredential.create({
    data: { userId, credentialId: `cred-${userId}`, publicKey: Buffer.from("k"), counter: 0 },
  });
  await prisma.pushSubscription.create({
    data: { userId, endpoint: `https://push.example.test/${userId}`, p256dh: "p", auth: "a" },
  });
  await prisma.passwordResetToken.create({ data: { userId, tokenHash: `t-${userId}`, purpose: "RESET", expiresAt } });
  await prisma.passkeyChallenge.create({ data: { userId, challenge: `c-${userId}`, type: "registration", expiresAt } });
  await prisma.syncOperationReceipt.create({ data: { userId, opId: "op", success: true } });
  await prisma.chatThread.create({
    data: { createdById: userId, title: "Private", messages: { create: { role: "USER", content: "hello" } } },
  });
}

async function privateRows() {
  const { prisma } = db;
  return Promise.all([
    prisma.passkeyCredential.count(),
    prisma.pushSubscription.count(),
    prisma.passwordResetToken.count(),
    prisma.passkeyChallenge.count(),
    prisma.syncOperationReceipt.count(),
    prisma.chatThread.count(),
    prisma.chatMessage.count(),
  ]);
}

beforeEach(() => {
  __clearAllRateLimits();
  vi.mocked(auth).mockReset();
  vi.mocked(signOut).mockReset();
});

describe("deleting your own account (#836)", () => {
  it("removes the member and everything private to them, and nobody else's", async () => {
    const admin = await member("ADMIN");
    const leaving = await member("MEMBER");
    await addPrivateData(admin.id);
    await addPrivateData(leaving.id);

    expect(await deleteAs(leaving)).toEqual({ success: "Your account was deleted." });
    expect(await exists(leaving.id)).toBe(false);
    expect(await exists(admin.id)).toBe(true);
    expect(await privateRows()).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(signOut).toHaveBeenCalledWith({ redirect: false });
    const events = await db.prisma.securityEventLog.findMany();
    expect(events.map((e) => [e.type, e.userId, e.email, e.detail])).toEqual([
      ["USER_DELETED", leaving.id, leaving.email, "deleted their own account"],
    ]);
  });

  it("keeps every record they added, trashed ones too, under the longest-standing admin", async () => {
    const admin = await member("ADMIN");
    await member("ADMIN");
    const leaving = await member("MEMBER");
    const contractId = await addRecords(leaving.id);
    const before = await rowsCreatedBy(leaving.id);
    expect(Object.values(before).every((n) => n > 0)).toBe(true);

    expect(await deleteAs(leaving)).toEqual({ success: "Your account was deleted." });
    expect(await rowsCreatedBy(admin.id)).toEqual(before);
    const contract = await db.prisma.contract.findUniqueOrThrow({ where: { id: contractId } });
    // An unchanged updatedAt keeps other members' offline edits valid.
    expect(contract).toMatchObject({ title: "Power", updatedById: null, snoozedById: null, updatedAt: OLD });
  });

  it("marks what they added as a former member's, and leaves other records alone", async () => {
    const admin = await member("ADMIN");
    const leaving = await member("MEMBER");
    await addRecords(admin.id);
    await addRecords(leaving.id);
    const before = await db.prisma.vehicle.findFirstOrThrow({ where: { createdById: leaving.id } });
    await deleteAs(leaving);
    for (const table of SHOWS_CREATOR) {
      const rows = await db.prisma.$queryRawUnsafe<{ flag: number | bigint | boolean; n: number | bigint }[]>(
        `SELECT "creatorRemoved" AS flag, COUNT(*) AS n FROM "${table}" GROUP BY 1 ORDER BY 1`,
      );
      const each = table === "contracts" ? 2 : 1;
      expect(rows.map((r) => [Number(r.flag), Number(r.n)]), table).toEqual([[0, each], [1, each]]);
    }
    const after = await db.prisma.vehicle.findUniqueOrThrow({ where: { id: before.id } });
    expect(after).toEqual({ ...before, createdById: admin.id, creatorRemoved: true });

    // It stays set when the admin holding the records leaves in turn.
    await member("ADMIN");
    await deleteAs(admin);
    expect(await db.prisma.vehicle.count({ where: { creatorRemoved: true } })).toBe(2);
  });

  it("keeps the mark on the staged Item when the record is edited later", async () => {
    await member("ADMIN");
    const leaving = await member("MEMBER");
    const product = await db.prisma.product.create({ data: { createdById: leaving.id, description: "Kettle" } });
    const loose = await db.prisma.inventoryItem.create({ data: { createdById: leaving.id, label: "Drill" } });
    await deleteAs(leaving);
    await db.prisma.$transaction(async (tx) => {
      await syncLegacyProduct(tx, product.id);
      await syncLegacyInventory(tx, loose.id);
    });
    const items = await db.prisma.item.findMany();
    expect(items.map((i) => i.creatorRemoved)).toEqual([true, true]);
  });

  it("covers every table that would block or cascade a household record", async () => {
    const tables = await db.prisma.$queryRawUnsafe<{ name: string }[]>("SELECT name FROM sqlite_master WHERE type = 'table'");
    const byRule: Record<string, string[]> = {};
    for (const { name } of tables) {
      const keys = await db.prisma.$queryRawUnsafe<{ table: string; from: string; on_delete: string }[]>(
        `SELECT "table", "from", "on_delete" FROM pragma_foreign_key_list('${name}')`,
      );
      for (const key of keys.filter((k) => k.table === "users")) (byRule[key.on_delete] ??= []).push(`${name}.${key.from}`);
    }
    const handedOver = CREATED_BY_TABLES.filter((t) => t !== "items").map((t) => `${t}.createdById`);
    expect(byRule.RESTRICT.sort()).toEqual(handedOver.sort());
    // Only a member's private data may go with them.
    expect(byRule.CASCADE.sort()).toEqual([
      "chat_threads.createdById",
      "passkey_credentials.userId",
      "password_reset_tokens.userId",
      "push_subscriptions.userId",
      "revoked_sessions.userId",
    ]);
  });

  it("lets a read-only member, and an admin with another admin left, go", async () => {
    const admin = await member("ADMIN");
    const other = await member("ADMIN");
    const readOnly = await member("READONLY");
    expect(await deleteAs(readOnly)).toHaveProperty("success");
    expect(await deleteAs(admin)).toHaveProperty("success");
    expect((await db.prisma.user.findMany()).map((u) => u.id)).toEqual([other.id]);
  });
});

describe("refused (#836)", () => {
  it("when signed out", async () => {
    await member("ADMIN");
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    expect(await deleteOwnAccount(null, form({ password: PASSWORD }))).toEqual({ error: "Not signed in." });
    expect(await db.prisma.user.count()).toBe(1);
  });

  it("with a wrong, empty, missing or oversized password", async () => {
    await member("ADMIN");
    const user = await member("MEMBER");
    expect(await deleteAs(user, "wrong")).toEqual({ error: "Incorrect password." });
    for (const password of ["", "x".repeat(1025)]) {
      expect(await deleteAs(user, password)).toMatchObject({ error: "Enter your password to delete your account." });
    }
    signInAs(user);
    expect(await deleteOwnAccount(null, form({}))).toMatchObject({ error: "Enter your password to delete your account." });
    expect(await exists(user.id)).toBe(true);
    expect(signOut).not.toHaveBeenCalled();
  });

  it("after too many wrong passwords, even with the right one", async () => {
    await member("ADMIN");
    const user = await member("MEMBER");
    for (let i = 0; i < RATE_LIMITS.reauth.limit; i++) await deleteAs(user, "wrong");
    expect(await deleteAs(user)).toEqual({ error: "Too many attempts. Try again later." });
    expect(await exists(user.id)).toBe(true);
  });

  it("for a member who never set a password", async () => {
    await member("ADMIN");
    const user = await member("MEMBER");
    await db.prisma.passwordResetToken.create({
      data: { userId: user.id, purpose: "INVITE", tokenHash: "open", expiresAt: new Date(Date.now() + 60_000) },
    });
    expect((await deleteAs(user))?.error).toContain("You haven't set a password yet.");
    expect(await exists(user.id)).toBe(true);
  });

  it("for the only admin, with nothing changed", async () => {
    const admin = await member("ADMIN");
    await member("MEMBER");
    await addRecords(admin.id);
    await addPrivateData(admin.id);
    const before = await rowsCreatedBy(admin.id);
    expect(await deleteAs(admin)).toEqual({ error: LAST_ADMIN });
    expect(await exists(admin.id)).toBe(true);
    expect(await rowsCreatedBy(admin.id)).toEqual(before);
    expect(await privateRows()).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(await db.prisma.securityEventLog.count()).toBe(0);
    expect(signOut).not.toHaveBeenCalled();
  });
});

describe("two admins acting at the same moment (#836)", () => {
  const admins = () => db.prisma.user.count({ where: { role: "ADMIN" } });

  // removeMember directly, without the password check in front: its bcrypt
  // compare would space the two out and hide a missing transaction.
  it("lets only one of two leaving admins go", async () => {
    const [a, b] = [await member("ADMIN"), await member("ADMIN")];
    const results = await Promise.allSettled([removeMember(a.id, "left"), removeMember(b.id, "left")]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: expect.any(LastAdminError) });
    expect(await admins()).toBe(1);
  });

  it("keeps an admin when one leaves while demoting the other", async () => {
    const [a, b] = [await member("ADMIN"), await member("ADMIN")];
    signInAs(a);
    await Promise.allSettled([updateMemberRole(b.id, null, form({ role: "MEMBER" })), removeMember(a.id, "left")]);
    expect(await admins()).toBe(1);
  });

  it("keeps an admin when two demote each other", async () => {
    const [a, b] = [await member("ADMIN"), await member("ADMIN")];
    signInAs(a);
    signInAs(b);
    const demote = form({ role: "MEMBER" });
    await Promise.all([updateMemberRole(b.id, null, demote), updateMemberRole(a.id, null, demote)]);
    expect(await admins()).toBe(1);
  });
});

describe("an admin removing a member", () => {
  it("works for a member who has added records, and keeps the records", async () => {
    const admin = await member("ADMIN");
    const target = await member("MEMBER");
    await addRecords(target.id);
    signInAs(admin);
    expect(await deleteUser(target.id)).toEqual({ success: "User removed." });
    expect(await exists(target.id)).toBe(false);
    expect(await db.prisma.contract.count({ where: { createdById: admin.id, creatorRemoved: true } })).toBe(2);
  });

  it("is refused for a member, for an unknown id, and for yourself", async () => {
    const admin = await member("ADMIN");
    const user = await member("MEMBER");
    signInAs(user);
    expect(await deleteUser(admin.id)).toEqual({ error: "Only admins can remove household members." });
    signInAs(admin);
    expect(await deleteUser("' OR 1=1 --")).toEqual({ error: "User not found." });
    signInAs(admin);
    expect(await deleteUser(admin.id)).toEqual({ error: "You can't remove your own account." });
    expect(await db.prisma.user.count()).toBe(2);
  });
});
