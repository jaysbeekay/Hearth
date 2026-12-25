-- #243: a Contract's last Cost review (ADR 0005): the household day someone
-- marked it Still needed, and who. The next Cost review counts from it.
-- Existing Contracts have never been reviewed, so both start empty.

ALTER TABLE "contracts" ADD COLUMN "lastCostReviewAt" DATETIME;
ALTER TABLE "contracts" ADD COLUMN "lastCostReviewById" TEXT REFERENCES "users" ("id") ON DELETE SET NULL ON UPDATE CASCADE;
