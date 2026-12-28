/** #380 staging backfill. Run only against an explicit SQLite copy. */
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { backfillItems } from "../src/lib/items/backfillItems";
import { assertDisposableTargets, assertNotSwitchedOver } from "./itemStageGuard";

async function main() {
const argument = process.argv[2];
if (!argument || process.argv.length !== 3 || !argument.startsWith("/")) {
  throw new Error("Usage: node --import tsx scripts/backfill-items.ts /absolute/path/to/copy.db");
}
const file = await stat(argument).catch(() => null);
if (!file?.isFile()) throw new Error("Pass an existing local database copy");
assertDisposableTargets([argument]);

const prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: `file:${resolve(argument)}` }) });

try {
  await assertNotSwitchedOver(prisma);
  const counts = await backfillItems(prisma);
  console.log(JSON.stringify({ ...counts, note: "Legacy Documents remain on their source records until the Document cutover." }, null, 2));
} finally {
  await prisma.$disconnect();
}
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
