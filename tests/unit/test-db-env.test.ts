// #998: the unit tests' database and uploads live in memory on Linux, so a
// test's time doesn't depend on how fast the disk syncs.
import { statfsSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { MEMORY_DIR, memoryDirUsable, testTmpBase } from "../helpers/testTmpBase";

const TMPFS_MAGIC = 0x01021994;
const dir = process.env.HEARTH_TEST_TMP_DIR ?? "";

it("puts each test file's database and uploads in a directory of its own under the base", () => {
  expect(path.dirname(dir)).toBe(testTmpBase());
  expect(process.env.DATABASE_URL).toBe(`file:${path.join(dir, "test.db")}`);
  expect(process.env.UPLOADS_DIR).toBe(path.join(dir, "uploads"));
});

it.runIf(memoryDirUsable())("keeps the test database in memory where the system has a writable /dev/shm", () => {
  expect(dir.startsWith(`${MEMORY_DIR}/`)).toBe(true);
  expect(statfsSync(dir).type).toBe(TMPFS_MAGIC);
});
