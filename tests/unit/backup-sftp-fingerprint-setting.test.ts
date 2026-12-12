import { describe, expect, it, vi } from "vitest";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import { auth } from "@/lib/auth";
import { saveBackupDestination } from "@/lib/actions/app-settings";
import { getSftpConfig } from "@/lib/appSettings";

// #710 — the Backups form's host key fingerprint is checked before anything
// is saved, and stored in one standard form.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const db = setupTestDb();

function form(fingerprint: string) {
  const data = new FormData();
  data.set("destination", "SFTP");
  data.set("sftpHost", "backup.example.test");
  data.set("sftpPort", "22");
  data.set("sftpUsername", "backup");
  data.set("sftpRemotePath", "/backups");
  data.set("sftpHostKeyFingerprint", fingerprint);
  return data;
}

describe("saving the SFTP host key fingerprint", () => {
  it("refuses a value that isn't a fingerprint and saves nothing", async () => {
    const admin = await createTestUser({ role: "ADMIN" });
    vi.mocked(auth).mockResolvedValue({ user: { id: admin.id, role: "ADMIN" } } as never);

    const result = await saveBackupDestination(null, form("MD5:aa:bb:cc"));
    expect(result).toMatchObject({ field: "sftpHostKeyFingerprint" });
    expect(result?.error).toContain("MD5:aa:bb:cc");
    expect(await db.prisma.appSetting.count()).toBe(0);
  });

  it("stores several fingerprints in standard form", async () => {
    const admin = await createTestUser({ role: "ADMIN" });
    vi.mocked(auth).mockResolvedValue({ user: { id: admin.id, role: "ADMIN" } } as never);
    const a = "A".repeat(43);
    const b = "B".repeat(43);

    const result = await saveBackupDestination(null, form(`${a}=\nsha256:${b}`));
    expect(result?.error).toBeUndefined();
    expect((await getSftpConfig()).hostKeyFingerprint).toBe(`SHA256:${a}, SHA256:${b}`);
  });
});
