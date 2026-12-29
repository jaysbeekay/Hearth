// Runs a #380 stage script (scripts/*.ts) against the test file's database
// and uploads directory, the way an operator runs it against a copy.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { TestDb } from "./testDb";

const repoRoot = path.resolve(__dirname, "../..");

export type StageScript = "backfill-items" | "backfill-item-documents" | "verify-item-stage";

export function runStageScript(db: TestDb, name: StageScript, extraEnv: Record<string, string> = {}) {
  const databasePath = db.databaseUrl.slice("file:".length);
  mkdirSync(db.uploadsDir, { recursive: true });
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", `scripts/${name}.ts`, databasePath, ...(name === "backfill-items" ? [] : [db.uploadsDir])],
    { cwd: repoRoot, env: { ...process.env, ITEM_STAGE_COPY: "yes-this-is-a-scratch-copy", ...extraEnv }, encoding: "utf8" },
  );
  return { status: result.status, stdout: result.stdout, output: `${result.stdout}${result.stderr}` };
}
