# Architecture

[Developing Hearth](development.md)

How each part of Hearth works, and the rules that keep it that way. Written for anyone
changing the code; `CLAUDE.md` says when to read which part.

## Writes: server actions

Almost all mutations live in
`src/lib/actions/*.ts` (`"use server"`), one file per domain (contracts, products, home,
trips, vehicles, wealth, backup, webhook, passkeys, app-settings, ai, modules, ical,
import). Each action: calls `auth()` to get the session (throws/redirects if absent),
validates `FormData` against a Zod schema from `src/lib/validation/`, does the Prisma
write, and `revalidatePath`s the affected route. `src/app/api/*` route handlers exist
mainly for things actions can't do — file-serving, MCP, cron/backup triggers, CSV/iCal
export, search, geocoding, and document AI-extraction/inbox endpoints called from client
components.

## Auth

`src/lib/auth.config.ts` defines the shared NextAuth config (JWT session
strategy, role on the session user, `PUBLIC_PATHS` for unauthenticated routes:
`/login`, `/setup`, `/forgot-password`, `/reset-password`, `/api/cron`, `/api/mcp`).
`src/lib/auth.ts` wires in the credentials provider, password reset, and TOTP
(`src/lib/totp.ts`). No public sign-up — new users are admin-invited only (Settings →
Users). Passkeys (WebAuthn via `@simplewebauthn`) are an optional second factor per user,
gated on `APP_URL` being set (used as the Relying Party ID); TOTP is a separate optional
second factor, both independent from passkeys.

## Opt-in modules

TRAVEL, HOME, VEHICLES, INVENTORY, WEALTH are enabled/disabled per
household via the `ModuleEnablement` table. `src/lib/modules/registry.ts` is the single
source of truth for module metadata (label, icon, href); `src/lib/modules/enablement.ts`
provides `requireModuleEnabled(key)` — call this at the top of any page/action that
belongs to an opt-in module so a disabled module 404s/redirects instead of silently
leaking data. Contracts and Products are always-on (not gated by a module).

## Document scanning

`src/lib/documents/` and `src/lib/ai/` have three
escalating stages, tried in order until enough fields are found:
1. Text extraction (`textExtraction.ts`): `pdftotext` for text-layer PDFs, `pdftoppm` +
   `tesseract` OCR for scans/photos. `.doc`/`.docx` skip straight to attach-only.
2. Regex/heuristic field extraction (`fieldExtraction.ts` + per-domain files like
   `invoiceFieldExtraction.ts`, `leaseAgreementExtraction.ts`, `tripFieldExtraction.ts`,
   etc.), optionally falling back to a local Ollama model. `needsAi` (`aiFallback.ts`) decides
   when to go past this stage: too few fields, or a missing key field (`KEY_FIELDS`: an end
   date or description the rules can normally read for that type).
3. Bring-your-own-key cloud AI
   (`src/lib/ai/providers/{anthropic,gemini,openai,openrouter,ollama}.ts`, dispatched via
   `src/lib/ai/extract.ts`), sending raw document bytes directly to the user's own
   configured provider/key — only used if stages 1–2 come up short. Each provider
   implements the same `ProviderCall` signature (`providers/types.ts`). User API keys are
   encrypted at rest with `ENCRYPTION_KEY` (`src/lib/crypto.ts`, AES-256-GCM) — this same
   key also gates offsite DB backup encryption.

Documents can also arrive un-linked via the "inbox" (`src/app/(app)/documents/inbox`,
`src/app/api/documents/inbox/`) — uploaded first, extracted/reviewed later, then attached
to a record (`InboxReviewClient.tsx`).

## Notifications

`src/lib/notifications/`: a single `scheduler.ts` (node-cron, schedule
from `REMINDER_CRON_SCHEDULE`) checks contracts/products/vehicles for crossed reminder
thresholds and fans out to whichever channels are configured — email (`email.ts`), push
via ntfy (`ntfy.ts`), and outbound webhooks (`webhook.ts`, HMAC-SHA256 signed). What to send
and when comes from the pure Reminder schedule (`reminderSchedule.ts`), which works on the Due
policy's entries; the health card uses the same schedule. Crossing several thresholds at once
(e.g. adding an already-overdue contract) sends one catch-up notification per channel, not one
per threshold. The sent log is keyed by the Due entry's date, so moving a date re-arms its
Reminders without any writer clearing the log (ADR 0003). `/api/cron` lets an external scheduler run every scheduled job that's due, through the same
`queueOwedScheduledJobs` decision as the ticker (`x-cron-secret` header, gated on `CRON_SECRET`
being set; `DISABLE_INTERNAL_SCHEDULER=true` turns the ticker off).

## Backups

`src/lib/backup/`: `snapshot.ts` takes a live `VACUUM INTO` SQLite snapshot,
encrypts it (AES-256-GCM, `ENCRYPTION_KEY`), then `s3.ts`/`sftp.ts` upload to whichever
destinations are configured; `scheduler.ts` runs this on `BACKUP_CRON_SCHEDULE` and prunes
past `BACKUP_RETENTION_COUNT`. Also triggerable from Settings (admin) or `POST /api/backup`.

## MCP server

`src/lib/mcp/server.ts`, mounted at `/api/mcp`: tools for LLM agents to
query household data. Gated on `MCP_TOKEN`, or `MCP_TOKENS` for one revocable
`label:token` pair per client (`Authorization: Bearer`; the endpoint 404s if neither is
set, same pattern as `CRON_SECRET`), and rate-limited.
- Read-only, always on: `list_contracts`, `get_contract`, `search_contracts`,
  `upcoming_renewals`, `spend_summary`, `whats_due`, `list_products`.
- Read-only, only while their module is enabled: `list_trips` (TRAVEL), `list_vehicles`
  (VEHICLES), `list_properties` (HOME), `list_inventory_items` (INVENTORY), `net_worth`
  (WEALTH).
- Import proposals, only for token labels in `MCP_IMPORT_LABELS`:
  `propose_import_contract`, `propose_import_product`, `propose_import_inventory_item`
  (INVENTORY). These validate against the form's schema and stage an
  `McpImportProposal` (`src/lib/mcp/imports.ts`); nothing is written until a household
  member approves it in Documents → Imports.

The read queries live in `src/lib/domainQueries.ts`, shared with the Assistant's read
tools. Never add a tool that writes a record directly (staged proposals only), and never
return credentials or raw document bytes.

## Wealth

`src/lib/wealth.ts`, `src/lib/prices.ts`: live price feeds from Yahoo
Finance (equities) and CoinGecko (crypto), cached and refreshed every 15 min. Cost basis is
computed from trade history, not stored — recomputed per view, using whichever method
(`Portfolio.costMethod`: FIFO by default, or average cost) that portfolio is set to.

## Document storage

`src/lib/storage.ts`: uploaded documents are saved under generated UUID
filenames on disk (never the user-supplied filename), keyed by owning record — prevents
path traversal and filename collisions. Writes go through the Document command
(`src/lib/commands/documents.ts`): `permanentlyDeleteDocumentCommand`/`purgeDocument` delete a
Document's row and file together, and record commands call `removeOwnerDocumentFiles(kind,
ownerId)` when they delete the owner — keep file deletion and DB-row deletion paired when
touching this. Every kind's file is served from `/api/documents/[id]`.

## Offline

`src/lib/offlineCache.ts`, `offlineQueue.ts`, `@serwist/next` service
worker: previously-visited pages are cached for read access when the server is
unreachable; writes made while offline are queued in IndexedDB (`idb`) and synced via
`/api/sync` on reconnect. `OfflineBanner`/`OfflineSyncManager` components surface this.

## Phone app

`ios-shell/www/` + `ios/`, `android/`, `capacitor.config.ts`: a Capacitor
app, separate from the Next.js app, that ships to the App Store/Play Store. It does **not**
bundle the Next.js app — `ios-shell/www/app.js` is a single hand-written vanilla-JS
entrypoint (~4k lines, no build step) synced into both native projects via `npm run
cap:sync`. Two runtime modes, chosen at first launch:
- **Connected mode**: WebView points at the user's own self-hosted Hearth server (URL
  entered by the user); Capacitor's `ServerConfig` plugin manages this handoff, with a
  localStorage debounce to detect the WKWebView error-page bounce-back on an unreachable
  server (`errorPath: index.html` in `capacitor.config.ts`) instead of retry-looping.
- **Standalone mode**: fully offline, device-local data in an encrypted SQLite DB
  (`@capacitor-community/sqlite`, AES via `iosIsEncryption`/`androidIsEncryption`) plus
  app-private file storage (`Filesystem` plugin) for documents — no server involved.
  Gated behind a one-time RevenueCat non-consumable purchase (`Purchases` plugin,
  entitlement `standalone_mode` / product `standalone_unlock`); connected mode stays free.
  Local reminders use `LocalNotifications` instead of the server's node-cron scheduler.
  Optional modules (vehicles/properties/inventory/trips/wealth) are toggled per-install via
  `Preferences`, mirroring the server's `ModuleEnablement` concept but stored locally.

Because this shell duplicates app logic by hand rather than sharing code with `src/`, a
change to a shared concept (a new field, a new module, a new record type) needs a matching
update in `ios-shell/www/app.js` to keep the standalone shell in sync. For the rules it
ports, the parity check is the shared case files, `tests/fixtures/*-cases.json` (Due policy,
Covers, Missing key details, Reminder plan, Due versus Housekeeping, Cost review, Item merge): each runs against `src`
in Vitest and against the shell in `npm run test:standalone`. Change a rule's case file with the rule, and add a
file (plus its line in `tests/unit/sharedRuleCases.test.ts`) when porting another. `npm run
test:mobile-packages` checks native dependency/config sync but not feature parity, so
anything without a case file is still a manual review item.

## Settings

`src/lib/env.ts`, `.env.example`: almost every optional feature
(email, ntfy, MCP, cron, Ollama fallback, barcode lookup, encryption/backups) is gated by
the presence of its env var(s) rather than a separate feature flag — check `.env.example`
for the full list and defaults before assuming a feature is unconfigured or misbehaving.
