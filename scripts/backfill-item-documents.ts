/** #380 copy-only Document backfill; run after backfill-items.ts on a DB copy. */
import { stat } from "node:fs/promises";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { assertDisposableTargets, assertNotSwitchedOver } from "./itemStageGuard";
import { backfillItemDocuments } from "../src/lib/items/backfillItemDocuments";

async function main() {
  const [databasePath, uploadsPath] = process.argv.slice(2);
  if (process.argv.length !== 4 || !databasePath?.startsWith("/") || !uploadsPath?.startsWith("/")) {
    throw new Error("Usage: node --import tsx scripts/backfill-item-documents.ts /absolute/copy.db /absolute/uploads-copy");
  }
  if (!(await stat(databasePath).catch(() => null))?.isFile() || !(await stat(uploadsPath).catch(() => null))?.isDirectory()) {
    throw new Error("Pass an existing database file and uploads directory copy");
  }
  assertDisposableTargets([databasePath, uploadsPath]);
  const prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: `file:${databasePath}` }) });
  try {
    await assertNotSwitchedOver(prisma);
    const counts = await backfillItemDocuments(prisma, uploadsPath);
    console.log(JSON.stringify({ ...counts, note: "Legacy rows and files remain until the Item cutover." }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
