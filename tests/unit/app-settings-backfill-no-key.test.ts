import { describe, expect, it, vi } from "vitest";
import { setupTestDb } from "../helpers/testDb";

// #710 — with no ENCRYPTION_KEY there is nothing to encrypt with, so the
// startup backfill leaves every row as it is.

vi.hoisted(() => {
  delete process.env.ENCRYPTION_KEY;
});

const { backfillAppSettingSecrets } = await import("@/lib/appSettings");

const db = setupTestDb();

describe("backfillAppSettingSecrets without ENCRYPTION_KEY", () => {
  it("changes nothing", async () => {
    await db.prisma.appSetting.create({ data: { key: "smtp.password", value: "mail-pass", encrypted: false } });
    expect(await backfillAppSettingSecrets()).toBe(0);
    expect(await db.prisma.appSetting.findUniqueOrThrow({ where: { key: "smtp.password" } })).toMatchObject({
      value: "mail-pass",
      encrypted: false,
    });
  });
});
