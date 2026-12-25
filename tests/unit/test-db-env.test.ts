// #998: the unit tests' database and uploads live in memory on Linux, so a
// test's time doesn't depend on how fast the disk syncs.
import { existsSync, statfsSync } from "node:fs";
import { expect, it } from "vitest";

const TMPFS_MAGIC = 0x01021994;
const hasMemoryDir = process.platform === "linux" && existsSync("/dev/shm");

it.runIf(hasMemoryDir)("keeps the test database in memory where the system has /dev/shm", () => {
  const dir = process.env.HEARTH_TEST_TMP_DIR ?? "";
  expect(dir.startsWith("/dev/shm/")).toBe(true);
  expect(statfsSync(dir).type).toBe(TMPFS_MAGIC);
  expect(process.env.DATABASE_URL).toBe(`file:${dir}/test.db`);
  expect(process.env.UPLOADS_DIR).toBe(`${dir}/uploads`);
});
