// Where the unit tests' per-file temp directory goes (testDbEnv.ts).
//
// #998: SQLite syncs to disk several times for every write, on the event
// loop, and one test makes hundreds of writes. On a disk whose syncs are
// slow (a CI runner's, now and then) that alone took a test past its
// timeout. These files are thrown away, so on Linux they go in memory,
// where a sync costs nothing.
import { accessSync, constants } from "node:fs";
import os from "node:os";

export const MEMORY_DIR = "/dev/shm";

export function memoryDirUsable(): boolean {
  if (process.platform !== "linux") return false;
  try {
    accessSync(MEMORY_DIR, constants.W_OK | constants.X_OK);
    return true;
  } catch {
    return false; // not there, or read-only: the disk it is
  }
}

export function testTmpBase(): string {
  return memoryDirUsable() ? MEMORY_DIR : os.tmpdir();
}
