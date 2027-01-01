# Configuration, reminders and webhooks

[Back to the README](../README.md)

## Configuration

All configuration is via environment variables — see [`.env.example`](../.env.example)
for the full list with defaults. Notable ones:

| Variable | Purpose |
| --- | --- |
| `AUTH_SECRET` | Signs session JWTs. With Docker it can stay blank (after v0.23.0): the container makes one on first start and keeps it in `./data/auth-secret`; deleting that file and restarting the container signs everyone out. Required otherwise. Generate with `openssl rand -base64 32`. |
| `APP_URL` | The public URL of the app (e.g. `https://hearth.example.com`). Required for passkeys — its hostname becomes the WebAuthn Relying Party ID. Also used in webhook `url` fields and reminder links. Unset by default: until you set it, links are left out of reminder emails and ntfy pushes (browser notifications still open the record), webhook `url` fields are `null`, invitations and calendar feeds are refused, and passkeys stay off. On Render, the service's own `onrender.com` address is used when it's unset. |
| `DATABASE_URL` | SQLite file path, e.g. `file:./data/app.db`. |
| `SQLITE_JOURNAL_MODE` | Optional. `DELETE` (default) or `WAL`. WAL lets pages keep loading while a large write commits. Only turn it on when `./data` is on a local disk: on a NAS share (NFS/SMB) or a Windows folder under WSL2 (`/mnt/c`) it can corrupt the database or stop the app starting. Under WAL the database also keeps `app.db-wal` and `app.db-shm` files; see the [Docker](self-hosting.md#self-hosting-with-docker) and [backup](self-hosting.md#database-backups) notes. Setting `DELETE` again switches an existing database back on the next start. |
| `SMTP_HOST` / `SMTP_USER` | Set both to enable email reminders. |
| `NTFY_TOPIC` | Set to enable push reminders via ntfy. |
| `VAPID_SUBJECT` | Optional. The contact (`mailto:…` or `https://…`) Web Push services see on every push. Defaults to `APP_URL` when that's https, otherwise the first admin's email address. |
| `REMINDER_CRON_SCHEDULE` | When the built-in scheduler checks for expiring contracts (cron syntax, default daily at 08:00). |
| `CRON_SECRET` | Optional. If set, enables `POST /api/cron` (with header `x-cron-secret`) so an external scheduler can run every scheduled job that's due, instead of or alongside the built-in scheduler. See [Running scheduled jobs from an external scheduler](#running-scheduled-jobs-from-an-external-scheduler). |
| `DISABLE_INTERNAL_SCHEDULER` | Optional. Set to `true` to turn off the built-in scheduler when `/api/cron` is called from outside. The job runner keeps running. Without a caller, no scheduled job is queued. |
| `AUTH_TRUST_HOST` | Set to `true` when running behind a reverse proxy (e.g. nginx) — see [Locking down access with nginx + mTLS](self-hosting.md#locking-down-access-with-nginx--mtls). |
| `TRUST_PROXY` | Set to `true` only when a reverse proxy in front of Hearth sets `X-Forwarded-For` (the HTTPS compose file does). Sign-in, password reset, passkey sign-in and MCP limits then key on the last address in that header, which must be the real client's: if a CDN or another proxy sits in front of yours, make your proxy replace the header with the client address (nginx `realip`), or every client looks like the CDN. Unset, the header is ignored, because a client reaching Hearth directly can write its own; sign-in is then limited per account (50 wrong passwords per 15 minutes; past that the account's sign-in pauses for everyone), password resets per email, and passkey and MCP limits are shared by every client with higher caps. Re-entering the password for a sensitive change has its own per-member limit either way. |
| `MCP_TOKEN` | Optional. If set, enables `GET/POST /api/mcp`, a read-only MCP server for querying contracts from an LLM agent — see [Querying contracts from an LLM (MCP)](mcp.md#querying-contracts-from-an-llm-mcp). |
| `MCP_TOKENS` | Optional. Comma-separated `label:token` pairs, one per MCP client, so each can be revoked on its own and is named in the access log. Enables the endpoint like `MCP_TOKEN`; both can be set. |
| `MCP_IMPORT_LABELS` | Optional. Comma-separated token labels (`default` for `MCP_TOKEN`) allowed to propose records for import over MCP. Proposals wait in Documents → Imports for approval. Unset keeps every token read-only. |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` | Optional. Set both to enable the local-LLM fallback for document auto-fill when heuristics can't confidently parse a scan — see [Auto-filling fields from a document](document-scanning-and-ai.md#auto-filling-fields-from-a-document). |
| `AI_EGRESS_PROXY_URL` | Optional. Routes outbound AI provider calls (document extraction and the chat assistant) through a local agent-firewall proxy such as Pipelock, instead of calling the provider directly — see [Routing AI traffic through an agent firewall](document-scanning-and-ai.md#routing-ai-traffic-through-an-agent-firewall-optional). |
| `BARCODE_LOOKUP_ENABLED` | Optional. Set to `true` to look up a scanned product barcode online and auto-fill its name/manufacturer — see [Barcode scanning for products](#barcode-scanning-for-products). |
| `BARCODE_LOOKUP_API_KEY` | Optional. A paid UPCitemdb API key for higher-limit barcode lookups, instead of the free keyless trial endpoint. |
| `MAP_TILE_URL` | Optional. Leaflet tile URL template for the Property map, e.g. `https://{s}.tiles.example/{z}/{x}/{y}.png?key=…`. Defaults to OpenStreetMap's standard tiles. The Content-Security-Policy follows the configured host. |
| `MAP_TILE_ATTRIBUTION` | Optional. Attribution HTML for a custom `MAP_TILE_URL`; defaults to the OpenStreetMap credit. |
| `MAP_TILE_SUBDOMAINS` | Optional. Values for `{s}` in `MAP_TILE_URL`, e.g. `abcd`. |
| `ENCRYPTION_KEY` | Optional. Generate with `openssl rand -base64 32`. Set to enable users bringing their own AI provider key for document extraction, and a prerequisite for offsite database backups — see [Bring your own AI key](document-scanning-and-ai.md#bring-your-own-ai-key) and [Database backups](self-hosting.md#database-backups). |
| `BLOCK_PRIVATE_NETWORK_TARGETS` | Optional. Set to `true` to refuse outbound requests (webhooks, ntfy, Ollama) to addresses on your own network. Off by default — LAN IPs and local hostnames are supported destinations. Cloud instance-metadata addresses are always refused either way. |
| `SETUP_TOKEN` | Optional. Generate with `openssl rand -hex 16`. If set, the first-run setup screen also asks for this value, so a server that's reachable before you've created your account can't be claimed by someone else — see [Security notes](self-hosting.md#security-notes). Ignored once setup is complete. |
| `BACKUP_CRON_SCHEDULE` / `BACKUP_RETENTION_COUNT` | Optional. Schedule (cron syntax, default daily at 03:00) and how many backups to keep per destination (default 7). |
| `BACKUP_S3_*` | Optional. Pre-populates the S3-compatible backup fields (`BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`, plus `BACKUP_S3_ENDPOINT`/`BACKUP_S3_REGION`/`BACKUP_S3_FORCE_PATH_STYLE` for non-AWS providers) — still requires picking "S3-compatible storage" in the backup destination dropdown under Household settings → Backups to activate it. See [Database backups](self-hosting.md#database-backups). |
| `BACKUP_SFTP_*` | Optional. Pre-populates the SFTP backup fields (`BACKUP_SFTP_HOST`, `BACKUP_SFTP_USERNAME`, plus `BACKUP_SFTP_PASSWORD` or `BACKUP_SFTP_PRIVATE_KEY`). Set `BACKUP_SFTP_HOST_KEY_FINGERPRINT` (the server's `SHA256:...` fingerprints, comma separated, read on the server with `for key in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf "$key"; done`; list every key type) so backups only go to that server; without it any host key is accepted — still requires picking "SFTP" in the backup destination dropdown to activate it. See [Database backups](self-hosting.md#database-backups). |
| `BACKUP_LOCAL_PATH` | Optional. Pre-populates the local-filesystem backup path — still requires picking "Local filesystem" in the backup destination dropdown to activate it. See [Database backups](self-hosting.md#database-backups). |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Optional. Set both to show a "Sign in with GitHub" button on the login page. Sign-up stays invite-only — GitHub sign-in only works for an email that already has an admin-invited Hearth account. |
| `EMAIL_INGEST_HOST` | Optional. Set to enable an IMAP mailbox household members can email or forward documents to — Hearth polls it on `EMAIL_INGEST_CRON_SCHEDULE` and drops attachments in the Documents inbox pre-classified for review. See `EMAIL_INGEST_PORT`/`EMAIL_INGEST_SECURE`/`EMAIL_INGEST_USER`/`EMAIL_INGEST_PASSWORD`/`EMAIL_INGEST_MAILBOX` in `.env.example` for the rest. `EMAIL_INGEST_ALLOWED_SENDERS` (addresses or `@domains`, comma separated) limits who can send: mail from anyone else is marked read and skipped, so use a mailbox kept for Hearth. From addresses can be forged, so this keeps out strangers, not a determined attacker. A list saved in Settings → Document ingestion is used instead; if that field is empty, this variable applies, and if both are empty any sender is accepted. |

If neither email nor ntfy is configured, the scheduler runs but sends nothing
(no errors).

## Notifications

Each contract and product has its own comma-separated list of reminder
thresholds (days before expiry, default `30,14,7,1`). Once a day (or on
whatever schedule you configure), the app checks all active contracts with an
end date and all products with a warranty end date, and sends a reminder on
each configured channel for the soonest threshold that's been crossed and not
already notified — so adding a contract or product that's already past
several thresholds only sends one catch-up reminder per channel, not one per
threshold.

Web Push goes to every device any member has turned it on for, read-only
members included. That's the same household-wide model as ntfy, and the same
records every member can already open in the app; the sent log is per record
and channel, not per device. Removing a device, or a member signing out on
it, stops the sends after that one, not a send already running: a device can
still get the notification that was being sent when it was removed.
Signing out drops the device's row on the server and then unsubscribes the
browser; if the server delete fails, the unsubscribe still happens and the
row goes on the next send, when the push service reports the device gone.
A browser shows a Reminder's content only while it last saw the member it's
for signed in there, as of their last page load or return to the tab, and
that session hasn't run out. Otherwise it shows an "Open Hearth to see it"
notice with none of the Reminder's content. It drops its subscription once
it's clear the session is over: the sign-in page confirmed nobody is signed
in, someone else signed in, or the session ran out more than a week ago.
Opening Hearth after a session ends lands on the sign-in page, which drops
the subscription as soon as it can reach the server (unless someone has
signed in again in another tab meanwhile), so push has to be turned on again
after signing back in. Changing or resetting a password turns push off on
all of that member's devices, though a push the push service had already queued
(Hearth asks them to keep one for up to a day) can still arrive and show on
a browser that hasn't loaded Hearth since. A session ended on the server by
a role change isn't seen until that browser next loads Hearth either.

The iOS and Android app's WebView has no Web Push, so in the app "Notify this
phone" schedules the household's Reminders for the next four months (up to
60) as notifications on the phone itself, at 9am local time on each
Reminder's day. It schedules them again each time the app opens, so a moved
date, a Snooze or a renewal reaches the phone the next time it's opened.
Unlike the server's channels there's no catch-up: a threshold already passed
when it was turned on doesn't notify. These Reminders aren't in the sent log
or the delivery health card, since the server never sends them. The sign-in
page cancels them, and another member signing in on the phone turns them off.

A build of the app that is set up for true push registers the phone as a
push device instead, and Reminders then reach it through Apple or Google
without the app being opened. See [Phone app: true push](mobile-app.md#mobile-app-true-push).

Rolling back to a release from before Web Push: delete the push rows from the
sent log first (`DELETE FROM notification_logs WHERE channel = 'PUSH';`),
since older builds don't know that channel and fail reading those rows.
Leave the `push_subscriptions` table and its `_prisma_migrations` row in
place: older builds ignore both, and dropping either breaks upgrading again.

### Running scheduled jobs from an external scheduler

Out of the box, Hearth's own scheduler checks every minute which scheduled
jobs are owed (the reminder check, backups, email ingestion and price
refreshes) and queues them. If you'd rather drive them from a systemd timer,
host cron, a NAS task scheduler or an uptime pinger, set `CRON_SECRET` and
call the endpoint:

```bash
curl -fsS -X POST -H "x-cron-secret: $CRON_SECRET" https://hearth.example.com/api/cron
```

One call queues every job that is due, using the same schedules as the
built-in scheduler (`REMINDER_CRON_SCHEDULE`, `BACKUP_CRON_SCHEDULE`,
`EMAIL_INGEST_CRON_SCHEDULE`, and Settings), then runs them. Backups and email
ingestion are only queued when they're set up; replacing a deleted member's
email address in the Security log is queued 90 days after the deletion; a price refresh is queued when
the Wealth module is on and the last one was at least 15 minutes ago. The
reminder check runs on every call, and sends only what hasn't been sent. Call
it as often as the shortest schedule you want kept, every 5 to 15 minutes
being typical: a call before a job is due leaves it alone, and one after a
missed time catches it up. Calls that overlap, or overlap with the built-in
scheduler, run each job once.

The response lists the job types that call queued:
`{"triggered":"REMINDER_CHECK","status":"DONE","enqueued":["REMINDER_CHECK","BACKUP_RUN"]}`.
A call only starts new jobs for about 30 seconds; anything not started by then
stays queued for the next call or for Hearth's job runner. A job already
running isn't cut short, so a call that starts a slow job (a large backup) stays
open for as long as that job takes, up to its 4.5 minute limit. Give your
scheduler's HTTP timeout at least that long: the job still finishes if the
client gives up, and the next call won't run it twice. A wrong secret gets
a 401, and the endpoint 404s while `CRON_SECRET` is unset.

To use only the external trigger, set `DISABLE_INTERNAL_SCHEDULER=true`. That
turns off the built-in scheduler and nothing else: Hearth's job runner
still works through queued jobs every 20 seconds, so a job queued by a call
that ran out of time (or the low-priority document text catch-up) is still
run. Don't set it without also calling `/api/cron`, or no scheduled job is
queued: no reminders, no backups.

## Webhooks

The app can notify other platforms — e.g. [Home Assistant](https://www.home-assistant.io)
or an MCP agent — when a contract, product warranty, vehicle date or
tenancy's lease end is approaching,
on the same schedule and thresholds as email/push reminders. Manage
endpoints from **Household settings → Integrations** (admin only): add a URL, optionally
set a signing secret, enable/disable, send a test delivery, and review the
last 10 deliveries (success/failure, HTTP status, timestamp).

Each delivery is a `POST` with a JSON body and these headers:

| Header | Purpose |
| --- | --- |
| `X-Webhook-Event` | The event name (see below). |
| `X-Webhook-Signature` | `sha256=<hex>`, an HMAC-SHA256 of the raw request body using the endpoint's signing secret. Only sent if a secret is configured. |

Verify it by recomputing the HMAC over the exact request body with your
secret and comparing to the header. Six events exist:

- **`contract.expiring`** / **`warranty.expiring`** / **`vehicle.expiring`** —
  sent once per record per threshold crossed (same dedup behavior as
  email/push: adding something already past several thresholds sends one
  catch-up delivery, not one per threshold). `url` links to the record and
  is `null` when `APP_URL` isn't set. `vehicle.expiring` also carries
  `field` — `regoExpiry`, `insuranceExpiry` or `nextServiceDue` — and its
  `url` points at `/vehicles/...` (before v0.20.0, vehicle reminders went
  out as `contract.expiring` with a `/contracts/...` URL). A contract with
  a notice period (and a renewal type other than fixed term) is reminded
  about its last day to give notice: `cancelBy` is that date,
  `daysRemaining` counts down to it, and `noticePeriodDays` is set; both are
  `null` otherwise. Body:

  ```json
  {
    "event": "contract.expiring",
    "kind": "contract",
    "id": "...",
    "title": "...",
    "detail": "...",
    "daysRemaining": 7,
    "endDate": "2026-07-03",
    "cancelBy": "2026-06-03",
    "noticePeriodDays": 30,
    "url": "https://<your APP_URL>/contracts/..."
  }
  ```

- **`contract.cost_review`** — a contract's Cost review is coming up (see
  Cost reviews in [Features](features.md)). Nothing is expiring and the contract often has no end
  date, so the review's day goes out as `costReviewOn`, and `daysRemaining`
  counts down to it. There is no `endDate`, `cancelBy` or
  `noticePeriodDays`. Sent once per threshold crossed, like the others. Body:

  ```json
  {
    "event": "contract.cost_review",
    "kind": "contract",
    "id": "...",
    "title": "...",
    "detail": "...",
    "daysRemaining": 7,
    "costReviewOn": "2026-11-08",
    "url": "https://<your APP_URL>/contracts/..."
  }
  ```

- **`tenancy.expiring`** — the same Reminder for the lease end of a rented
  property's current tenancy. `kind` is `tenancy`, `id` is the tenancy,
  `propertyId` its property, `title` the property's label, and `endDate` the
  lease end. There is no `detail`: the tenant's name never leaves the
  household by webhook or ntfy (email reminders include it). A tenancy has
  no page of its own, so `url` points at the property (`/home/...`). Body:

  ```json
  {
    "event": "tenancy.expiring",
    "kind": "tenancy",
    "id": "...",
    "title": "Beach Flat",
    "propertyId": "...",
    "daysRemaining": 30,
    "endDate": "2026-11-24",
    "url": "https://<your APP_URL>/home/..."
  }
  ```

- **`webhook.test`** — sent by the "Send test" button on the Settings page:

  ```json
  { "event": "webhook.test", "message": "This is a test notification from Hearth.", "sentAt": "..." }
  ```

For Home Assistant, point the URL at a
[webhook trigger](https://www.home-assistant.io/docs/automation/trigger/#webhook-trigger)
(`/api/webhook/<id>`) and branch the automation on `trigger.json.event`.
For an MCP-based agent like Hermes, pair this with the read-only
[MCP server](mcp.md) — the webhook tells the agent something is expiring, and `/api/mcp`
lets it look up the details and answer follow-up questions.

If an endpoint is unreachable or returns a non-2xx status, that delivery
is logged as failed and retried the next time the threshold check runs
(same retry semantics as email) — other enabled endpoints still receive
the same event.

## Barcode scanning for products

When adding a new product, you can tap the scan icon next to the Barcode
field to scan its UPC/EAN barcode with your device's camera instead of typing
it in. Scanning happens entirely client-side using [ZXing](https://github.com/zxing-js/library)
— no image or video ever leaves your browser. Scanning requires a secure
context (HTTPS or `localhost`), so it won't work over plain HTTP on a LAN
address; the barcode can still be typed in manually in that case.

The barcode is always saved with the product once scanned (or typed). Looking
it up online to auto-fill the product's name and manufacturer is a separate,
opt-in step: set `BARCODE_LOOKUP_ENABLED=true` to enable it. When enabled, the
scanned number is sent to [UPCitemdb](https://www.upcitemdb.com)'s free,
keyless trial endpoint (rate-limited per IP) to look up the product; set
`BARCODE_LOOKUP_API_KEY` (from a paid UPCitemdb plan) to use their
higher-limit endpoint instead. Leaving lookup disabled still lets you scan
and save the barcode — it just won't auto-fill anything from it.
