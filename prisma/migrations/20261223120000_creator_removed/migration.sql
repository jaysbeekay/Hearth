-- #836: marks records whose creator has been removed from the household, so
-- they say "Added by a former member". Written by hand: Prisma's own SQL for
-- a required column with a default rebuilds every table, while SQLite can add
-- it in place. Existing rows read as false.

ALTER TABLE "contracts" ADD COLUMN "creatorRemoved" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "products" ADD COLUMN "creatorRemoved" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "trips" ADD COLUMN "creatorRemoved" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "properties" ADD COLUMN "creatorRemoved" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "vehicles" ADD COLUMN "creatorRemoved" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "inventory_items" ADD COLUMN "creatorRemoved" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "items" ADD COLUMN "creatorRemoved" BOOLEAN NOT NULL DEFAULT false;
