import type { Prisma } from "@/generated/prisma/client";

/**
 * #380 switch-over step: hands each Product's Reminder log and scan-review
 * rows to the Item staged from it, so a Reminder that was already sent isn't
 * sent again and a field that was already reviewed isn't asked about again.
 *
 * Nothing calls this before the switch-over. Until then the legacy scheduler
 * and review screens still read these rows as the Product's, and a copy made
 * ahead of time would be counted twice by the household Reminder health and
 * the dashboard's failed-Reminder rows. Rows of a Product with no staged Item
 * are left alone, which the stage verifier reports before any switch-over.
 *
 * Run it once, in the switch-over's transaction, with the legacy writers
 * stopped. If a Product row with the same key turns up after a move (the
 * legacy app ran again), a second run fails on the unique key and rolls
 * back rather than guess which row wins.
 */
export async function moveWarrantyHistoryToItems(tx: Prisma.TransactionClient) {
  const reminderLogs = await tx.$executeRaw`
    UPDATE notification_logs
    SET ownerType = 'ITEM',
        ownerId = (SELECT id FROM items WHERE items.legacyProductId = notification_logs.ownerId)
    WHERE ownerType = 'PRODUCT'
      AND ownerId IN (SELECT legacyProductId FROM items WHERE legacyProductId IS NOT NULL)`;
  const reviewFields = await tx.$executeRaw`
    UPDATE extraction_review_fields
    SET ownerType = 'ITEM',
        ownerId = (SELECT id FROM items WHERE items.legacyProductId = extraction_review_fields.ownerId),
        itemId = (SELECT id FROM items WHERE items.legacyProductId = extraction_review_fields.ownerId),
        productId = NULL
    WHERE ownerType = 'PRODUCT'
      AND ownerId IN (SELECT legacyProductId FROM items WHERE legacyProductId IS NOT NULL)`;
  return { reminderLogs, reviewFields };
}
