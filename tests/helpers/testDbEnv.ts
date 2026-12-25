// Vitest setup file (vitest.config.ts → test.setupFiles), run before every
// unit test file. Points DATABASE_URL and UPLOADS_DIR at a fresh temp
// directory before anything can import "@/lib/prisma" or "@/lib/env", so no
// unit test can ever reach the real ./data database or uploads. The database
// file stays empty unless the test file calls setupTestDb() (testDb.ts).
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";

// #998: SQLite syncs to disk several times for every write, on the event
// loop, and one test makes hundreds of writes. On a disk whose syncs are
// slow (a CI runner's, now and then) that alone took a test past its
// timeout. These files are thrown away, so on Linux they go in memory,
// where a sync costs nothing.
const MEMORY_DIR = "/dev/shm";
const baseDir = process.platform === "linux" && existsSync(MEMORY_DIR) ? MEMORY_DIR : os.tmpdir();
const dir = mkdtempSync(path.join(baseDir, "hearth-unit-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db")}`;
process.env.UPLOADS_DIR = path.join(dir, "uploads");
process.env.HEARTH_TEST_TMP_DIR = dir;
// src/lib/prisma.ts caches its client on globalThis outside production; drop
// any client a previous file in this worker left behind for its own database.
delete (globalThis as { prisma?: unknown }).prisma;
delete (globalThis as { hearthPrismaClients?: unknown }).hearthPrismaClients;

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
