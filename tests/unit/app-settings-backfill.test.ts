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
    await db.prisma.appSetting.createMany({
      data: [
        { key: "smtp.password", value: "mail-pass", encrypted: false },
        { key: "backup.sftp.privateKey", value: "-----BEGIN KEY-----", encrypted: false },
        { key: "push.vapidPrivateKey", value: "vapid", encrypted: false },
        { key: "smtp.host", value: "mail.example.com", encrypted: false },
      ],
    });

    expect(await backfillAppSettingSecrets()).toBe(3);

    const rows = Object.fromEntries(
      (await db.prisma.appSetting.findMany()).map((r) => [r.key, r] as const),
    );
    for (const key of ["smtp.password", "backup.sftp.privateKey", "push.vapidPrivateKey"]) {
      expect(rows[key].encrypted).toBe(true);
      expect(rows[key].value).not.toContain("mail-pass");
    }
    expect(rows["smtp.host"]).toMatchObject({ encrypted: false, value: "mail.example.com" });
    expect(await getAppSetting("smtp.password")).toBe("mail-pass");
    expect(await getAppSetting("backup.sftp.privateKey")).toBe("-----BEGIN KEY-----");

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
    expect((await settingsSavedAt("backup."))?.toISOString()).toBe(savedAt.toISOString());
    expect((await settingsSavedAt("emailIngest."))?.toISOString()).toBe(savedAt.toISOString());
  });
});
