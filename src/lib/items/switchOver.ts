import path from "node:path";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { isModuleEnabled } from "@/lib/modules/enablement";
import { ensureNotificationLogBackfill } from "@/lib/notifications/logBackfill";
import { backfillItems } from "@/lib/items/backfillItems";
import { backfillItemDocuments } from "@/lib/items/backfillItemDocuments";
import { ITEMS_CANONICAL_SETTING, ITEMS_SWITCHING_HOLD_MS, ITEMS_SWITCHING_SETTING, itemsAreCanonical } from "@/lib/items/canonical";
import { itemCutoverReadiness } from "@/lib/items/cutoverReadiness";
import { moveWarrantyHistoryToItems } from "@/lib/items/warrantyHistory";

/** The switch-over stopped before it changed which records the household uses. */
export class SwitchOverRefusedError extends Error {
  constructor(public readonly problems: string[]) {
    super(`The move to items stopped: ${problems[0]}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ""}`);
    this.name = "SwitchOverRefusedError";
  }
}

// A staged Document must be in Trash exactly when its original is: a copy
// left live by a failed mirror would be served once Items are the records.
export async function documentTrashMismatches(): Promise<string[]> {
  const [staged, products, inventory] = await Promise.all([
    prisma.itemDocument.findMany({ where: { sourceKind: { in: ["PRODUCT", "INVENTORY_ITEM"] } }, select: { sourceKind: true, sourceDocumentId: true, deletedAt: true } }),
    prisma.productDocument.findMany({ select: { id: true, deletedAt: true } }),
    prisma.inventoryItemDocument.findMany({ select: { id: true, deletedAt: true } }),
  ]);
  const original = new Map<string, Date | null>([
    ...products.map((doc) => [`PRODUCT:${doc.id}`, doc.deletedAt] as const),
    ...inventory.map((doc) => [`INVENTORY_ITEM:${doc.id}`, doc.deletedAt] as const),
  ]);
  return staged
    .filter((doc) => (doc.deletedAt === null) !== ((original.get(`${doc.sourceKind}:${doc.sourceDocumentId}`) ?? null) === null))
    .map((doc) => `document ${doc.sourceKind}/${doc.sourceDocumentId} is in Trash on one side only`);
}

// A Warranty in Trash whose linked Inventory item is still in use: one Item
// can't be both. Bringing the Item back would bring the deleted Warranty and
// its Reminders back with it, so the household settles these first.
async function deletedWarrantiesStillLinked(): Promise<string[]> {
  const products = await prisma.product.findMany({
    where: { deletedAt: { not: null }, warrantyForItems: { some: { deletedAt: null } } },
    select: { id: true, description: true },
  });
  return products.map((product) => `"${product.description}" is in Trash while a record linked to it is still in use: restore it, or delete it permanently, first (${product.id})`);
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

const holdIsFresh = (value: string | null | undefined, at: Date) => {
  const started = Date.parse(value ?? "");
  return Number.isFinite(started) && at.getTime() - started < ITEMS_SWITCHING_HOLD_MS;
};

// The hold is this run's own: its value is the time this run last renewed it.
async function renewHold(previous: string): Promise<string> {
  const value = new Date().toISOString();
  const { count } = await prisma.appSetting.updateMany({ where: { key: ITEMS_SWITCHING_SETTING, value: previous }, data: { value } });
  if (count !== 1) throw new SwitchOverRefusedError(["the hold on changes was lifted while the move was running"]);
  return value;
}

async function assertHoldStillOurs(tx: Tx, value: string) {
  const row = await tx.appSetting.findUnique({ where: { key: ITEMS_SWITCHING_SETTING }, select: { value: true } });
  if (row?.value !== value || !holdIsFresh(value, new Date())) {
    throw new SwitchOverRefusedError(["the hold on changes ran out before the move finished"]);
  }
}

/**
 * #380: makes Items the household's records. Nothing calls this yet; running
 * it needs the owner's sign-off, and it can't be undone from inside the app
 * (restore the backup taken before it).
 *
 * It holds Product and Inventory item writes, brings the staged Items and
 * their Documents up to date, checks them, and then in one transaction hands
 * the Reminder and scan-review history across and turns the switch on. Any
 * failure before that transaction commits leaves the old records in use.
 * `now` is only the time written on what the switch-over revokes or trashes;
 * the hold runs on the real clock, as the writers it holds do.
 */
export async function switchOverToItems(now: Date = new Date()) {
  if (await itemsAreCanonical()) return { switched: false as const, reason: "already" as const };
  const running = await prisma.appSetting.findUnique({ where: { key: ITEMS_SWITCHING_SETTING }, select: { value: true } });
  if (holdIsFresh(running?.value, new Date())) throw new SwitchOverRefusedError(["a move to items is already running"]);
  let hold = new Date().toISOString();
  await prisma.appSetting.upsert({ where: { key: ITEMS_SWITCHING_SETTING }, create: { key: ITEMS_SWITCHING_SETTING, value: hold }, update: { value: hold } });
  try {
    const items = await backfillItems(prisma);
    hold = await renewHold(hold);
    const documents = await backfillItemDocuments(prisma, path.resolve(env.uploadsDir));
    hold = await renewHold(hold);
    const readiness = await itemCutoverReadiness();
    const problems = [...readiness.problems, ...(await documentTrashMismatches()), ...(await deletedWarrantiesStillLinked())];
    if (problems.length > 0) throw new SwitchOverRefusedError(problems);
    // Reminder logs written before the log table had owner columns get them first, so the move below sees them.
    await ensureNotificationLogBackfill();
    const moved = await prisma.$transaction(async (tx) => {
      await assertHoldStillOurs(tx, hold);
      // A Warranty still in use isn't lost to a deleted record that was linked to it.
      const restored = await tx.$executeRaw`
        UPDATE items SET deletedAt = NULL
        WHERE deletedAt IS NOT NULL AND legacyProductId IN (SELECT id FROM products WHERE deletedAt IS NULL)`;
      // That deleted record's own Documents stay deleted: they go to Trash on the Item.
      const trashedDocuments = await tx.$executeRaw`
        UPDATE item_documents SET deletedAt = ${now}
        WHERE deletedAt IS NULL AND sourceKind = 'INVENTORY_ITEM'
          AND itemId IN (SELECT id FROM items WHERE deletedAt IS NULL)
          AND sourceDocumentId IN (
            SELECT d.id FROM inventory_item_documents d JOIN inventory_items i ON i.id = d.inventoryItemId WHERE i.deletedAt IS NOT NULL)`;
      const history = await moveWarrantyHistoryToItems(tx);
      // An approved import points at the Item its record became.
      const imports = await tx.$executeRaw`
        UPDATE mcp_import_proposals
        SET recordId = COALESCE(
          (SELECT id FROM items WHERE items.legacyProductId = mcp_import_proposals.recordId),
          (SELECT itemId FROM item_legacy_inventories WHERE inventoryItemId = mcp_import_proposals.recordId),
          recordId)
        WHERE kind IN ('PRODUCT', 'INVENTORY_ITEM') AND recordId IS NOT NULL`;
      // A share link to an Inventory item's Document was dead while Inventory was off: it stays dead.
      const revokedLinks = (await isModuleEnabled("INVENTORY", tx))
        ? 0
        : await tx.$executeRaw`
            UPDATE document_share_links SET revokedAt = ${now}
            WHERE revokedAt IS NULL AND documentId IN (SELECT id FROM inventory_item_documents)`;
      await tx.appSetting.upsert({ where: { key: ITEMS_CANONICAL_SETTING }, create: { key: ITEMS_CANONICAL_SETTING, value: "1" }, update: { value: "1" } });
      return { restoredFromTrash: restored, trashedDocuments, ...history, imports, revokedLinks };
    });
    return { switched: true as const, items, documents, ...moved };
  } finally {
    // Only this run's hold: a second run that was refused mustn't lift the first one's.
    await prisma.appSetting.deleteMany({ where: { key: ITEMS_SWITCHING_SETTING, value: hold } });
  }
}
