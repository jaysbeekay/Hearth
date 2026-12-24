-- #939: a password an admin chose must be replaced at the member's next
-- sign-in. Written by hand, like 20261223120000_creator_removed: SQLite adds
-- the column in place. Existing accounts read as false.

ALTER TABLE "users" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
