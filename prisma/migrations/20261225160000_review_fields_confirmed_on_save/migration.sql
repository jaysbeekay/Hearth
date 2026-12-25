-- #1001: a save that confirmed a scan on the spot used to leave its scanned
-- fields as waiting for review, hidden only because the record wasn't held
-- for review. Mark those as reviewed at the time they were written, so they
-- don't come back if the record is held for review again. Fields on a record
-- that is held for review are left waiting. Who confirmed isn't known here.
UPDATE "extraction_review_fields"
SET "reviewedAt" = "updatedAt"
WHERE "reviewedAt" IS NULL
  AND "contractId" IN (SELECT "id" FROM "contracts" WHERE "extractionPending" = false);

UPDATE "extraction_review_fields"
SET "reviewedAt" = "updatedAt"
WHERE "reviewedAt" IS NULL
  AND "productId" IN (SELECT "id" FROM "products" WHERE "extractionPending" = false);
