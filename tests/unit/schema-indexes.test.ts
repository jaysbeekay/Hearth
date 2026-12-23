import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { setupTestDb } from "../helpers/testDb";

const db = setupTestDb();

// #862 — an index only the migrations know about is dropped by the next
// migration Prisma generates.
describe("schema.prisma", () => {
  it("lists every deletedAt index the migrations create", async () => {
    const schema = readFileSync(path.join(process.cwd(), "prisma/schema.prisma"), "utf8");
    const listed = [...schema.matchAll(/^model \w+ \{[\s\S]*?^\}/gm)]
      .filter(([model]) => model.includes("@@index([deletedAt])"))
      .map(([model]) => model.match(/@@map\("(\w+)"\)/)?.[1]);
    const created = await db.prisma.$queryRawUnsafe<{ tbl_name: string }[]>(
      "SELECT tbl_name FROM sqlite_master WHERE type = 'index' AND name = tbl_name || '_deletedAt_idx'",
    );
    expect(created.length).toBeGreaterThan(0);
    expect(created.map((row) => row.tbl_name).sort()).toEqual(listed.sort());
  });
});
