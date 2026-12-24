import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const { file } = vi.hoisted(() => ({ file: { path: "" } }));
vi.mock("../../e2e/env", () => ({
  get DATABASE_URL() {
    return `file:${file.path}`;
  },
}));

import { openTestDb } from "../../e2e/db";

const ROOT = path.resolve(__dirname, "../..");
const dir = mkdtempSync(path.join(tmpdir(), "hearth-e2e-db-"));
file.path = path.join(dir, "test.db");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Another process, like the app server: in this one, waiting for the lock would
// also stop the timer that releases it.
const HOLD_LOCK = `
  const Database = require("libsql");
  const db = new Database(process.argv[1]);
  db.exec("CREATE TABLE held (a)");
  db.exec("BEGIN EXCLUSIVE");
  console.log("locked");
  setTimeout(() => db.exec("COMMIT"), 500);
`;

describe("the browser tests' database (#926)", () => {
  it("waits for the app's lock instead of failing with SQLITE_BUSY", async () => {
    const holder = spawn(process.execPath, ["-e", HOLD_LOCK, file.path], { cwd: ROOT, stdio: ["ignore", "pipe", "inherit"] });
    await new Promise((resolve) => holder.stdout.once("data", resolve));
    const db = openTestDb();
    try {
      const { rows } = await db.execute("SELECT count(*) AS n FROM held");
      expect(Number(rows[0].n)).toBe(0);
    } finally {
      db.close();
    }
  });

  it("is only opened through openTestDb", () => {
    // prepare-db.ts runs before the server starts. A spec's own database, such as
    // spec 16's restored copy or one in memory, isn't shared with the app.
    const allowed = ["db.ts", "prepare-db.ts"];
    const direct = readdirSync(path.join(ROOT, "e2e"), { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".ts") && /\bcreateClient\(\{[^}]*\bDATABASE_URL\b/.test(readFileSync(path.join(ROOT, "e2e", name), "utf8")))
      .map((name) => name.split(path.sep).join("/"));
    expect(direct.filter((name) => !allowed.includes(name))).toEqual([]);
  });
});
