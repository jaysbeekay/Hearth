-- #939: a member whose password an admin chose must replace it at first sign-in.
-- Existing members stay false and are left alone.
ALTER TABLE "users" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
