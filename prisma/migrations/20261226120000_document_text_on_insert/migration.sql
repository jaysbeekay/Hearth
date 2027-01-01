-- #581: an Inbox Document filed onto one of these kinds arrives with its
-- text already extracted, so the insert trigger has to carry it into
-- document_search_fts. The #314 triggers inserted NULL, because these
-- tables had no extractedText column until #398.
--
-- Triggers only: no table is rebuilt and no row changes. Rows that are
-- already indexed are untouched (their text reaches the index through the
-- _au trigger when their extraction job finishes).
--
-- These _ai triggers are now the canonical definitions for their tables
-- (the ones in 20260828000000_add_document_search_fts are superseded). A
-- later migration that rebuilds one of these tables must re-create this
-- version; e2e/prepare-db.ts checks for it.
--
-- Rolling back below this release needs nothing: an older build never
-- inserts text into these tables, so the triggers insert NULL as before.

-- trip_segment_documents (TRIP_SEGMENT)
DROP TRIGGER IF EXISTS "fts_trip_segment_documents_ai";
CREATE TRIGGER "fts_trip_segment_documents_ai" AFTER INSERT ON "trip_segment_documents" BEGIN
  INSERT INTO "document_search_fts" (kind, ownerId, docId, filename, extractedText)
  VALUES ('TRIP_SEGMENT', NEW."tripSegmentId", NEW."id", NEW."filename", NEW."extractedText");
END;

-- rental_statement_documents (RENTAL_STATEMENT)
DROP TRIGGER IF EXISTS "fts_rental_statement_documents_ai";
CREATE TRIGGER "fts_rental_statement_documents_ai" AFTER INSERT ON "rental_statement_documents" BEGIN
  INSERT INTO "document_search_fts" (kind, ownerId, docId, filename, extractedText)
  VALUES ('RENTAL_STATEMENT', NEW."rentalStatementId", NEW."id", NEW."filename", NEW."extractedText");
END;

-- home_item_documents (HOME_ITEM)
DROP TRIGGER IF EXISTS "fts_home_item_documents_ai";
CREATE TRIGGER "fts_home_item_documents_ai" AFTER INSERT ON "home_item_documents" BEGIN
  INSERT INTO "document_search_fts" (kind, ownerId, docId, filename, extractedText)
  VALUES ('HOME_ITEM', NEW."homeItemId", NEW."id", NEW."filename", NEW."extractedText");
END;

-- vehicle_item_documents (VEHICLE_ITEM)
DROP TRIGGER IF EXISTS "fts_vehicle_item_documents_ai";
CREATE TRIGGER "fts_vehicle_item_documents_ai" AFTER INSERT ON "vehicle_item_documents" BEGIN
  INSERT INTO "document_search_fts" (kind, ownerId, docId, filename, extractedText)
  VALUES ('VEHICLE_ITEM', NEW."vehicleItemId", NEW."id", NEW."filename", NEW."extractedText");
END;

-- trade_documents (TRADE)
DROP TRIGGER IF EXISTS "fts_trade_documents_ai";
CREATE TRIGGER "fts_trade_documents_ai" AFTER INSERT ON "trade_documents" BEGIN
  INSERT INTO "document_search_fts" (kind, ownerId, docId, filename, extractedText)
  VALUES ('TRADE', NEW."tradeId", NEW."id", NEW."filename", NEW."extractedText");
END;
