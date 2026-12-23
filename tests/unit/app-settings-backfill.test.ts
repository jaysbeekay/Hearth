import { describe, expect, it, vi } from "vitest";
import { setupTestDb } from "../helpers/testDb";

// #710 — secret settings saved before ENCRYPTION_KEY was set stayed in the
// clear until someone saved them again. Startup now encrypts them.

vi.hoisted(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
});

const { backfillAppSettingSecrets, getAppSetting, settingsSavedAt } = await import("@/lib/appSettings");

const db = setupTestDb();

describe("backfillAppSettingSecrets", () => {
  it("encrypts plaintext secrets, leaves other settings alone, and is idempotent", async () => {
    const secrets = {
      "smtp.password": "mail-pass",
      "backup.sftp.privateKey": "-----BEGIN KEY-----",
      "push.vapidPrivateKey": "vapid-private-key",
    };
    await db.prisma.appSetting.createMany({
      data: [
        ...Object.entries(secrets).map(([key, value]) => ({ key, value, encrypted: false })),
        { key: "smtp.host", value: "mail.example.com", encrypted: false },
      ],
    });

    expect(await backfillAppSettingSecrets()).toBe(3);

    const rows = Object.fromEntries(
      (await db.prisma.appSetting.findMany()).map((r) => [r.key, r] as const),
    );
    for (const [key, value] of Object.entries(secrets)) {
      expect(rows[key].encrypted).toBe(true);
      expect(rows[key].value).not.toContain(value);
      expect(await getAppSetting(key)).toBe(value);
    }
    expect(rows["smtp.host"]).toMatchObject({ encrypted: false, value: "mail.example.com" });

    expect(await backfillAppSettingSecrets()).toBe(0);
  });

  it("leaves updatedAt alone, so the backup and email schedules keep their anchor", async () => {
    const savedAt = new Date("2026-01-02T03:04:05.000Z");
    await db.prisma.appSetting.createMany({
      data: [
        { key: "backup.sftp.password", value: "sftp-pass", encrypted: false, updatedAt: savedAt },
        { key: "emailIngest.password", value: "imap-pass", encrypted: false, updatedAt: savedAt },
      ],
    });

    expect(await backfillAppSettingSecrets()).toBe(2);

    for (const row of await db.prisma.appSetting.findMany()) {
      expect(row.encrypted).toBe(true);
      expect(row.updatedAt.toISOString()).toBe(savedAt.toISOString());
    }
    expect(await getAppSetting("backup.sftp.password")).toBe("sftp-pass");
    expect(await getAppSetting("emailIngest.password")).toBe("imap-pass");
    expect((await settingsSavedAt("backup."))?.toISOString()).toBe(savedAt.toISOString());
    expect((await settingsSavedAt("emailIngest."))?.toISOString()).toBe(savedAt.toISOString());
  });

  // #741 — a save landing between the backfill's read and its write wins.
  it("leaves a setting saved while it runs alone, and doesn't count it", async () => {
    const key = "smtp.password";
    await db.prisma.appSetting.create({ data: { key, value: "old-pass", encrypted: false } });

    // The backfill gets the rows as they were before the save.
    const staleRead = db.prisma.appSetting.findMany();
    await staleRead;
    await db.prisma.appSetting.update({ where: { key }, data: { value: "new-pass" } });
    const read = vi.spyOn(db.prisma.appSetting, "findMany").mockReturnValueOnce(staleRead);
    try {
      expect(await backfillAppSettingSecrets()).toBe(0);
      expect(read).toHaveBeenCalledOnce();
    } finally {
      read.mockRestore();
    }

    expect(await db.prisma.appSetting.findUnique({ where: { key } })).toMatchObject({ value: "new-pass", encrypted: false });
  });
});
