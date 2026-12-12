import { describe, expect, it, vi } from "vitest";
import { backupFileName } from "@/lib/backup/fileName";

// #710 — SFTP pruning used to delete every regular file in the remote
// directory beyond the newest N, not just Hearth's backups.

const { deleted, entries } = vi.hoisted(() => ({
  deleted: [] as string[],
  entries: [] as { name: string; type: string; modifyTime: number }[],
}));

vi.mock("ssh2-sftp-client", () => ({
  default: class {
    async connect() {}
    async end() {}
    async list() {
      return entries;
    }
    async delete(file: string) {
      deleted.push(file);
    }
  },
}));
vi.mock("@/lib/appSettings", () => ({
  getSftpConfig: vi.fn(async () => ({ host: "h", port: 22, username: "u", password: "p", privateKey: "", remotePath: "/backups", hostKeyFingerprint: "" })),
}));

const { pruneSftp } = await import("@/lib/backup/sftp");

describe("pruneSftp", () => {
  it("deletes only Hearth backups beyond the retention count", async () => {
    const backup = (day: string) => backupFileName(new Date(`2026-12-${day}T03:00:00.000Z`));
    entries.push(
      { name: backup("01"), type: "-", modifyTime: 1 },
      { name: backup("02"), type: "-", modifyTime: 2 },
      { name: backup("03"), type: "-", modifyTime: 3 },
      { name: "someone-elses-archive.tar", type: "-", modifyTime: 0 },
      { name: "older-dir", type: "d", modifyTime: 0 },
    );

    await pruneSftp(1);

    expect(deleted.sort()).toEqual([`/backups/${backup("01")}`, `/backups/${backup("02")}`].sort());
  });
});
