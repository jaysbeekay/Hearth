-- #243: Cost reviews (ADR 0005) are on from this release, every six months
-- unless an admin chooses otherwise. The day they are switched on is stored,
-- so a Contract that has never been reviewed counts from it and existing
-- Contracts aren't Overdue at once. For a household upgrading, and for a new
-- one, that day is when this migration runs (the UTC day: at most a day off
-- the household's, which moves the first review by a day and no more).
INSERT OR IGNORE INTO "app_settings" ("key", "value", "encrypted", "updatedAt")
VALUES ('costReview.since', strftime('%Y-%m-%d', 'now'), 0, CURRENT_TIMESTAMP);
