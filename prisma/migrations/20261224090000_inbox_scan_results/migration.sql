-- #798: the finished scan of each waiting Inbox document, per type, so it isn't sent to the AI again.
ALTER TABLE "inbox_documents" ADD COLUMN "scanResults" TEXT;
