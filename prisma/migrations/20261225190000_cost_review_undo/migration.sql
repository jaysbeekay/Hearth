-- #243: what a Contract's last Cost review was before the latest Still
-- needed answer, kept so that answer's Undo puts back exactly that and
-- nothing a browser sends. Empty until someone answers.

ALTER TABLE "contracts" ADD COLUMN "costReviewBeforeAt" DATETIME;
ALTER TABLE "contracts" ADD COLUMN "costReviewBeforeById" TEXT;
