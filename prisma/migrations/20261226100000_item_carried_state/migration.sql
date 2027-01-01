-- #380: the staged Item and Warranty gain what a Product carries besides its
-- fields, so the switch-over loses none of it: the Snooze (#354), the
-- scan-review state (#200) and who last edited the record. Scan-review rows
-- gain a link to the Item they move to at the switch-over. Additive; the
-- legacy tables are untouched. The new ITEM value of NotificationOwnerType
-- and ExtractionReviewOwnerType needs no SQL: SQLite stores Prisma enums as
-- TEXT.
--
-- Hand-written, as in 20261103180000_record_snooze: `prisma migrate diff`
-- wants to rebuild the tables and drop the document search FTS5 shadow
-- tables. SQLite allows a REFERENCES clause on an added column whose default
-- is NULL.

-- AlterTable
ALTER TABLE "items" ADD COLUMN "updatedById" TEXT REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "items" ADD COLUMN "extractionPending" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "items" ADD COLUMN "extractionConfirmedAt" DATETIME;

-- AlterTable
ALTER TABLE "warranties" ADD COLUMN "snoozedUntil" DATETIME;
ALTER TABLE "warranties" ADD COLUMN "snoozedFor" TEXT;
ALTER TABLE "warranties" ADD COLUMN "snoozedById" TEXT REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "extraction_review_fields" ADD COLUMN "itemId" TEXT REFERENCES "items" ("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "extraction_review_fields_itemId_idx" ON "extraction_review_fields"("itemId");
