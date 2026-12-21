-- #708: the time step of the last TOTP code used to sign in, so it can't be used again.
ALTER TABLE "users" ADD COLUMN "totpLastUsedStep" INTEGER;
