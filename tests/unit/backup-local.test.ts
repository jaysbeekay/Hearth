import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const { getLocalConfig } = vi.hoisted(() => ({ getLocalConfig: vi.fn() }));
vi.mock("@/lib/appSettings", () => ({ getLocalConfig }));

import { decryptBuffer, encryptBuffer } from "@/lib/crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { pruneLocal, uploadToLocal } from "@/lib/backup/local";
import { backupFileName, isBackupFileName } from "@/lib/backup/fileName";

const dirs: string[] = [];
process.env.ENCRYPTION_KEY = "F0CiTt+ImWBEgZWCI0tjldALraXIJ5XDLAvTWQqrRmI=";

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("local backup destination", () => {
  it("writes backup bytes and prunes oldest files to retention", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "hearth-backup-"));
    dirs.push(dir);
    getLocalConfig.mockResolvedValue({ path: dir });

    const oldName = backupFileName(new Date("2026-12-01T03:00:00.000Z"));
    const newName = backupFileName(new Date("2026-12-02T03:00:00.000Z"));
    await uploadToLocal(Buffer.from("old"), oldName);
    await new Promise((resolve) => setTimeout(resolve, 10));
    await uploadToLocal(Buffer.from("new"), newName);
    expect(await stat(path.join(dir, newName))).toBeTruthy();

    await pruneLocal(1);
    expect(await readdir(dir)).toEqual([newName]);
  });

  // #710 — the backup path is a directory the admin picks; pruning used to
  // delete everything in it beyond the newest N, not just backups.
  it("prunes only Hearth's own backup files, leaving anything else in the directory", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "hearth-backup-"));
    dirs.push(dir);
    getLocalConfig.mockResolvedValue({ path: dir });

    await writeFile(path.join(dir, "notes.txt"), "keep me");
    await writeFile(path.join(dir, "contracts-manual-copy.db.enc"), "keep me too");
    await mkdir(path.join(dir, "photos"));
    for (const day of ["01", "02", "03"]) {
      await uploadToLocal(Buffer.from(day), backupFileName(new Date(`2026-12-${day}T03:00:00.000Z`)));
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    await pruneLocal(1);
    expect((await readdir(dir)).sort()).toEqual(
      [
        "contracts-manual-copy.db.enc",
        "notes.txt",
        "photos",
        backupFileName(new Date("2026-12-03T03:00:00.000Z")),
      ].sort(),
    );
  });

  it("recognises only the backup file name pattern", () => {
    expect(isBackupFileName(backupFileName(new Date("2026-12-11T15:30:00.123Z")))).toBe(true);
    for (const name of ["notes.txt", "contracts-.db.enc", "contracts-2026-12-11.db.enc", "x/contracts-2026-12-11T15-30-00-123Z.db.enc"]) {
      expect(isBackupFileName(name)).toBe(false);
    }
  });

  it("round-trips an encrypted SQLite-like snapshot without plaintext magic", async () => {
    const plaintext = Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.from("fixture-row")]);
    const encrypted = encryptBuffer(plaintext);
    expect(encrypted.subarray(0, 16).toString()).not.toBe("SQLite format 3\0");
    expect(decryptBuffer(encrypted)).toEqual(plaintext);

    const dir = await mkdtemp(path.join(os.tmpdir(), "hearth-backup-"));
    dirs.push(dir);
    getLocalConfig.mockResolvedValue({ path: dir });
    await uploadToLocal(encrypted, "snapshot.db.enc");
    expect(await stat(path.join(dir, "snapshot.db.enc"))).toBeTruthy();
    expect(await readdir(dir)).toEqual(["snapshot.db.enc"]);
  });
});
