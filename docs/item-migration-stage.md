# Item migration stage (#380)

The Product and InventoryItem routes remain canonical while the Item tables are
staged. The hidden Item preview reads staged rows and sends Item form edits
through the existing InventoryItem transaction, which mirrors them back to the
stage. It does not replace the existing routes.

On a stopped installation, copy both the SQLite database and uploads tree to
scratch paths. Copy the database's `-wal` and `-shm` sidecar files with it if
they exist (`SQLITE_JOURNAL_MODE=WAL` keeps recent writes there until a
checkpoint), or take the copy with SQLite's own backup instead, for example
`sqlite3 /path/to/app.db ".backup /absolute/copy.db"`. A copy of `app.db`
alone can be missing data. Run these commands against the copies,
substituting absolute paths:

Use the inline `DATABASE_URL=...` prefix for `prisma migrate deploy` only;
don't `export` it. The backfills treat whatever this shell's `DATABASE_URL`
and `UPLOADS_DIR` point at as live, so an exported copy path is refused. If
the shell does point at the copy, either unset both variables or set
`ITEM_STAGE_COPY=yes-this-is-a-scratch-copy`. That token only covers the
shell's own variables and never unlocks `./data/...` or `/app/data/...`.

```sh
DATABASE_URL=file:/absolute/copy.db npx prisma migrate deploy
node --import tsx scripts/backfill-items.ts /absolute/copy.db
node --import tsx scripts/backfill-item-documents.ts /absolute/copy.db /absolute/uploads-copy
node --import tsx scripts/verify-item-stage.ts /absolute/copy.db /absolute/uploads-copy
```

The backfills are rerunnable and retain all legacy rows and files. A rerun
also retires staged rows whose legacy record is gone (a purge whose staged
cleanup failed), follows an Inventory item that was linked or unlinked
without its mirror, and removes staged file copies no staged Document points
at. Never run the backfills after the switch-over: they treat the legacy
tables as the truth.

A legacy Document whose own file is already missing doesn't stop the Document
backfill: its row is staged, and both the backfill and the verifier list it
under `missingLegacyFiles`. A wrong or empty uploads path looks exactly the
same, so the verifier fails until you have checked the list and rerun it with
`ITEM_STAGE_ACCEPT_MISSING_FILES=<the number listed>`. Restore the files from
a backup first if you have one. Once the
copy passes, take a fresh backup and repeat the sequence during a maintenance
window against the primary database and uploads tree. Run the verifier again
before enabling `ITEMS_PREVIEW=1`. Keep the primary paths absolute and verify
them before running the backfills, because these scripts write their target.

The two backfills refuse a path that is, or is inside, the live install's
database or uploads directory (this shell's `DATABASE_URL`/`UPLOADS_DIR`, and
the default `./data/app.db`, `./data/uploads` and `/app/data/...`). For the
primary run only, after taking the fresh backup, set
`ITEM_STAGE_PRIMARY=yes-i-have-a-fresh-backup`. To roll back, stop the app and
restore that backup (database file and uploads tree together); the legacy
tables and files are never modified by the backfills, so the staged tables can
also simply be left unused.

The verifier
exits nonzero when links, Warranty ownership, the carried state below,
Document metadata/version links, or copied file bytes differ. It is read-only. Review the `mergeConflictFields`
of staged Items before a public cutover. Re-run the verifier on a new, recent
copy after correcting any source or staging issues.

The runtime `itemCutoverReadiness` gate also checks relational ownership before
serving the hidden preview. It does not compare uploaded file bytes; the copy
verifier must pass before enabling the preview. This stage does not authorize a
public route or navigation cutover.

## What a staged Item carries besides its fields

A Product holds more than its fields, and the stage keeps all of it:

- **Snooze** (`snoozedUntil`, `snoozedFor`, `snoozedById`) is on the staged
  Warranty. Snooze and Unsnooze mirror it; the mirror is best-effort and
  logged, and a backfill rerun repairs it.
- **Scan-review state** (`extractionPending`, `extractionConfirmedAt`), who
  last edited the record and when (`updatedById`, `updatedAt`) and when it
  was added (`createdAt`) are on the staged Item. A merged Item takes them
  from its Product.

The verifier compares each of these, so a stage that lost a Snooze fails. A
stage filled before these columns existed is stale until each record is next
edited: rerun `backfill-items.ts` after upgrading, before the verifier.

The **Reminder log** and the **scan-review field rows** stay with the Product
until the switch-over, because the legacy scheduler and review screens still
read them and a copy would be counted twice. The switch-over must call
`moveWarrantyHistoryToItems` (`src/lib/items/warrantyHistory.ts`) in its
transaction: it hands each Product's rows to the Item staged from it, so a
Reminder that was already sent isn't sent again, provided the Item scheduler
reads the log by `ITEM`, the Item's id and the same `warrantyEndDate` field.
Nothing calls it before then. It runs once, with the legacy writers stopped;
a second run after new Product rows fails on the unique key and rolls back.

**Trash at the switch-over.** A staged Item is in Trash when its Warranty or
any linked Inventory item is, from the earliest of their dates
(`mergeItemSources`). Before the switch-over that mends itself: the old
record's own 30-day clean-up re-syncs the Item. After it nothing does, and
Recently deleted purges the whole Item 30 days from that date, including the
half nobody deleted. So the switch-over must first put back every staged Item
whose Warranty or a linked Inventory item is still live (clear its
`deletedAt`), or refuse to run while one exists.

## Cutover gate: Document mirrors

Staged Document mirrors (`mirrorStagedDocument`) are best-effort, and so are
the staged file copies made when an InventoryItem moves between Items: those
are queued during the legacy transaction and copied after it commits
(`src/lib/items/stagedFileMoves.ts`), so a missing staged file or a full disk
never rolls back a legacy edit. They run
after the legacy Document write and only log on failure, and the runtime
readiness gate does not compare Document metadata, bytes or search-index
freshness. So a failed mirror can leave the stage stale without anything
noticing. This staging PR deliberately leaves it that way, because nothing
public reads the stage.

The public cutover PR must not ship unless all of these hold:

1. With the app stopped, the full sequence above (migrate, both backfills,
   `verify-item-stage.ts`) passes against a frozen snapshot of the primary
   database and uploads tree, taken immediately before the cutover deploy.
   A nonzero verifier exit blocks the deploy.
2. The cutover PR includes tests that inject a failing Document mirror and
   show that the verifier detects the divergence and that a backfill rerun
   repairs it.
3. The rollback backup from the maintenance-window run is kept until the
   cutover is confirmed.

The injected-failure tests in (2) must cover these known divergence paths,
which a row count can't see:

- a staged Document whose predecessor's mirror is missing loses its
  `supersedesId` link (`syncLegacyDocument.ts`), so the verifier must check
  version chains, not only counts;
- `purgeProduct`'s staged cleanup is logged, not retried, after the legacy
  delete (`commands/products.ts`);
- a queued file copy that fails after commit (`stagedFileMoves.ts`).

`tests/unit/item-stage-divergence.test.ts` injects each of these (and an
Inventory item unlinked or purged without its mirror), and shows the verifier
failing and a backfill rerun repairing the stage.

`itemCutoverReadiness` loads every row of the eight tables on each preview
request. That's acceptable behind `ITEMS_PREVIEW=1`, but the cutover must not
run it on public reads: replace it with targeted checks or a cached result.

## Running the switch-over

An admin runs it from **Household settings → Move to items**
(`src/app/(app)/settings/items-move`, action `moveToItems`), which calls
`switchOverToItems` (`src/lib/items/switchOver.ts`). The row is offered until
the household's records have moved. Other installs migrate this way too: the
Docker image ships no scripts.

The command holds Warranty and Inventory writes (`items.switching`, renewed
every minute), runs both backfills from inside the app, checks the stage, and
in one transaction hands the history across and sets `items.canonical`. Any
refusal changes nothing, and the screen lists every reason. A Document whose
file is missing stops it until the admin enters exactly that number.

Before running it:

- Take a backup. Nothing inside Hearth undoes the move.
- Run it while nobody else is using Hearth. A write that passed its check just
  before the hold was set can still commit during the copy, and the OCR result
  writer and member removal aren't held. The command takes a digest of the
  four legacy tables before the copy and again inside its last transaction,
  and refuses when they differ, so such a write stops the move (run it again)
  rather than being left out of the Items. What remains: a request that
  passed its check before the hold and commits only after the whole move has
  finished writes to the retired tables and is lost.
- Avoid the minute a Reminder run is due. A run in flight at the switch can
  write a log row under the old owner, which nothing moves afterwards; the
  cost is one Reminder that may be sent a second time.
- Keep the page open. If the request is cut off (a proxy timeout), the server
  may still finish: reload the page to see. If the server itself died mid-run,
  the hold lapses 15 minutes after its last renewal; until then Warranty and
  Inventory changes, and a second run, are refused.
