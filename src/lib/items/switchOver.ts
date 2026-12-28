import path from "node:path";
import { env } from "@/lib/env";
import { prisma } from "@/lib/prisma";
import { isModuleEnabled } from "@/lib/modules/enablement";
import { ensureNotificationLogBackfill } from "@/lib/notifications/logBackfill";
import { backfillItems } from "@/lib/items/backfillItems";
import { backfillItemDocuments } from "@/lib/items/backfillItemDocuments";
import { ITEMS_CANONICAL_SETTING, ITEMS_SWITCHING_SETTING, itemsAreCanonical } from "@/lib/items/canonical";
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

/**
 * #380: makes Items the household's records. Nothing calls this yet; running
 * it needs the owner's sign-off, and it can't be undone from inside the app
 * (restore the backup taken before it).
 *
 * It holds Product and Inventory item writes, brings the staged Items and
 * their Documents up to date, checks them, and then in one transaction hands
 * the Reminder and scan-review history across and turns the switch on. Any
 * failure before that transaction commits leaves the old records in use.
 */
export async function switchOverToItems(now: Date = new Date()) {
  if (await itemsAreCanonical()) return { switched: false as const, reason: "already" as const };
  await prisma.appSetting.upsert({ where: { key: ITEMS_SWITCHING_SETTING }, create: { key: ITEMS_SWITCHING_SETTING, value: now.toISOString() }, update: { value: now.toISOString() } });
  try {
    const items = await backfillItems(prisma);
    const documents = await backfillItemDocuments(prisma, path.resolve(env.uploadsDir));
    const readiness = await itemCutoverReadiness();
    const problems = [...readiness.problems, ...(await documentTrashMismatches())];
    if (problems.length > 0) throw new SwitchOverRefusedError(problems);
    // Reminder logs written before the log table had owner columns get them first, so the move below sees them.
    await ensureNotificationLogBackfill();
    const inventoryOn = await isModuleEnabled("INVENTORY");
    const moved = await prisma.$transaction(async (tx) => {
      // An Item is in Trash only when every record it was made from is.
      const restored = await tx.$executeRaw`
        UPDATE items SET deletedAt = NULL
        WHERE deletedAt IS NOT NULL
          AND (legacyProductId IN (SELECT id FROM products WHERE deletedAt IS NULL)
            OR id IN (SELECT l.itemId FROM item_legacy_inventories l JOIN inventory_items i ON i.id = l.inventoryItemId WHERE i.deletedAt IS NULL))`;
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
      const revokedLinks = inventoryOn
        ? 0
        : await tx.$executeRaw`
            UPDATE document_share_links SET revokedAt = ${now}
            WHERE revokedAt IS NULL AND documentId IN (SELECT id FROM inventory_item_documents)`;
      await tx.appSetting.upsert({ where: { key: ITEMS_CANONICAL_SETTING }, create: { key: ITEMS_CANONICAL_SETTING, value: "1" }, update: { value: "1" } });
      return { restoredFromTrash: restored, ...history, imports, revokedLinks };
    });
    return { switched: true as const, items, documents, ...moved };
  } finally {
    await prisma.appSetting.deleteMany({ where: { key: ITEMS_SWITCHING_SETTING } });
  }
}
