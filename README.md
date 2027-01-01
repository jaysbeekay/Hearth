# Hearth

A self-hostable household management app. Track contracts and warranties, plan
trips, log home maintenance, and manage rental properties — all in one place,
with optional reminders before anything expires.

## Quick start

```bash
docker compose up -d
```

Open `http://localhost:3000` — you'll be sent to `/setup` to create the first admin account.

**Minimum required environment variables:**

| Variable | Description |
|---|---|
| `DATABASE_URL` | SQLite path — defaults to `file:./data/app.db`, i.e. `/app/data/app.db` inside the container |
| `AUTH_SECRET` | Session signing key — generate with `openssl rand -base64 32` |

Everything else is optional. Set `SMTP_*` to enable email reminders, `NTFY_*` for push notifications via ntfy (Web Push to members' own browsers needs no setup), `OLLAMA_BASE_URL` for local AI extraction, and `S3_*` / `SFTP_*` for offsite backups. See the full reference below and `.env.example` for all available variables.

## Deploy

| Where | How |
|---|---|
| Your own server, NAS or VPS | Docker, below: [Self-hosting with Docker](#self-hosting-with-docker) |
| Your own Render account | [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/jaysbeekay/Hearth) A paid Render service with a persistent disk. See [Deploy to Render](#deploy-to-render) below. |
| Managed hosting, no server to run | [PikaPods](https://www.pikapods.com/) runs open-source apps from their Docker images. Hearth isn't listed there yet; the details a host needs are below. |
| Vercel and other serverless hosts | Not supported. See [Why not serverless](#why-not-serverless-vercel-netlify-workers). |

### Deploy to Render

> **Needs the first Hearth release after v0.19.2, or later.** That release
> adds the `/api/health` endpoint Render checks. Until it is published, a
> deploy from the button fails its health check.

1. Click the button, sign in to Render, and approve the Blueprint
   ([`render.yaml`](render.yaml)). It creates one web service from the Docker
   image, with a 1 GB disk at `/app/data`. The 2 GB instance is the default
   (about $25/month at Render's October 2026 prices); 512 MB costs about $7
   and suits households that rarely scan documents. Render's free tier can't
   keep data.
2. When asked for `TZ`, enter your timezone, e.g. `Australia/Sydney`.
3. Render generates `AUTH_SECRET`, `ENCRYPTION_KEY` and `SETUP_TOKEN`. Copy
   `SETUP_TOKEN` from the service's Environment page, then open the
   service's `onrender.com` URL to finish setup.
4. Using your own domain? Add it in Render, and set `APP_URL` to
   `https://your.domain` *before* anyone registers a passkey: passkeys are tied
   to the domain.
5. To update, read [`CHANGELOG.md`](CHANGELOG.md), then use *Manual Deploy →
   Deploy latest reference*.

Any host that runs a Docker image with a persistent volume can run Hearth:

- **Image**: `jaysbeekay/hearth:<version>` (or `:latest`), serving HTTP on port `3000`.
- **Volume**: mount persistent storage at `/app/data`. The database, uploaded
  documents and local backups all live there.
- **Health check**: `GET /api/health` returns `200 {"status":"ok"}` when the
  app can read its database, or `503` otherwise. It needs no login and
  returns nothing else. With Docker Compose, you can add a `healthcheck`
  that runs `wget -qO- http://localhost:3000/api/health`.
- **Env vars**: `AUTH_SECRET` (required), `APP_URL` (the public `https://`
  URL; passkeys are tied to it), `ENCRYPTION_KEY` and `SETUP_TOKEN` (both
  strongly recommended on anything internet-facing). Everything else is
  optional; see `.env.example`.

[`docs/deployment/one-click.md`](docs/deployment/one-click.md) has the full
assessment of PikaPods, Render and Vercel: costs, where your data lives, and
security notes.

## Features

**Contracts & warranties**
- Track contracts (insurance, telecom, subscriptions, loans, rentals, and more)
  with provider, dates, cost, billing frequency, renewal type, and contact details
- Track product warranties with manufacturer, vendor, serial number, purchase date,
  and price — attach an invoice or product photo
- Scan a product's barcode (UPC/EAN) to auto-fill name and brand from an online database
- Attach documents (PDF/images/Word) to contracts or products — uploading a document
  auto-fills fields like provider, dates, and cost via AI/heuristic extraction
- Configurable reminder thresholds per contract/product (e.g. 30/14/7/1 days before expiry)
- Reminders via email (SMTP), push notifications ([ntfy](https://ntfy.sh)), and/or Web Push to each member's own browsers and phones
- Cost reviews: a contract that renews automatically, has a cost and has no notice deadline comes up in Needs attention every six months, with what it costs a year, until someone marks it **Still needed** or cancels it. Reminders go out for it like any other date. An admin sets how often, or switches them off, under **Household settings → Reminders → Cost reviews**
- Reminders card per record — enabled, next reminder date, thresholds, delivery
  channel/status, last sent, last failure — plus a one-off "Send test reminder" action
- Auto-filled fields from a scanned document require an explicit confirmation before
  reminders go live, so an incorrect extracted date or cost can't silently slip through
- Star a document Important for quick retrieval, and filter contracts/warranties by
  Expiring soon, Expired, Needs review, or Missing document
- A Documents inbox holds uploads that couldn't be immediately filed — unclassified, needs
  review, extraction failed, or a possible duplicate of something already saved — with
  options to attach a duplicate as a new version, keep it separate, or discard it
- An inbox document can also be added to a Service record, Maintenance record, Rental
  statement, Trip segment or Trade that already exists
- Forward or email documents to a configured IMAP mailbox — Hearth polls it, guesses the
  document type, and drops it in the inbox pre-classified for review
- Global search across every module supports the same filters, plus finding documents
  still sitting in the inbox, with copy-to-clipboard on policy numbers, serial numbers,
  VINs, and confirmation codes on detail pages

**Travel** *(opt-in module)*
- Plan trips as itineraries with flight, lodging, and activity segments
- Upload booking confirmations — AI extraction pre-fills confirmation codes, dates, locations, and costs
- Shared household-wide so all members can view each other's trips

**Properties** *(opt-in module)*
- Track properties and log maintenance, repairs, and improvements against each one
- Attach receipts/invoices and record costs, providers, and dates
- Track tenancies and rental income statements per property

**Wealth** *(opt-in module)*
- Track share, ETF, and crypto portfolios — full CRUD for portfolios, holdings, and trades with document attachments
- Live price feeds via Yahoo Finance (equities — ASX, NYSE, NASDAQ, LSE, TSX, etc.) and CoinGecko (crypto); prices are cached and auto-refreshed every 15 minutes
- Cost basis calculation, configurable per portfolio between FIFO (default) and average cost; unrealised gain/loss and gain% shown per holding and per portfolio
- Import trades from a broker CSV — auto-detects CommSec, SelfWealth, Stake, and generic formats; preview before confirming
- Net worth dashboard combining portfolio value, property valuations (HOME module), and inventory items (INVENTORY module) with a live donut breakdown
- Property valuations: record estimated values against each HOME property; staleness warning after 12 months

**Vehicles** *(opt-in module)*
- Track cars with make, model, year, licence plate, VIN, and registration/insurance expiry dates
- Log service history, repairs, registration, roadworthy checks, and modifications against each vehicle
- Attach receipts/invoices to any record
- Configurable reminders before registration or insurance lapses — same threshold/channel system as contracts
- AI extraction pre-fills service record details when you upload a receipt or invoice

**Passkeys**
- Register Face ID, Touch ID, or a security key as an alternative to your password from **My account → Passkeys**
- Passkeys are per-user and opt-in — passwords continue to work normally
- Adding a passkey asks for your current password; resetting a forgotten password removes your passkeys, so add them again afterwards
- Signing in with a passkey appears as a second button on the login page
- Requires `APP_URL` to be set to the correct hostname (used as the WebAuthn Relying Party ID)

**Platform**
- Optional bring-your-own-key AI extraction (Claude/Gemini/OpenAI) per user for higher accuracy
- DB-backed system settings — configure SMTP, ntfy, Ollama, S3/SFTP backup, and more from the UI
- Offsite database backups to S3-compatible storage or SFTP on a configurable schedule
- Dashboard with active/expiring/expired counts and estimated monthly spend
- Multi-user/household accounts — everyone sees the same data
- Admin-invite-only (no public sign-up) since this stores sensitive household data — with SMTP configured, adding a member sends a 48-hour expiring invitation link to set their own password, instead of the admin choosing one
- Optional "Sign in with GitHub" on the login page (`GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`) — still only works for an email with an existing admin-invited account, it doesn't bypass the invite-only model
- Help page links straight to the project's GitHub issue templates for reporting a bug or suggesting an enhancement
- Optional AI egress-proxy support — route document extraction/chat assistant calls through a local agent-firewall proxy (e.g. Pipelock) for network-level inspection of outbound AI traffic (`AI_EGRESS_PROXY_URL`)
- Mobile-friendly responsive UI, installable as a PWA ("Add to Home Screen")
- **Offline read cache** — a service worker caches previously-visited pages so they're still browsable when your home server is unreachable; an amber banner appears and writes are queued locally and synced automatically when you reconnect. Records created offline show up immediately as a "Pending sync" card on their list page — editable or discardable before they've synced (Contracts, Products, Vehicles, Travel, Home, Inventory)
- **AI Assistant** (bring-your-own-key chat) streams its replies as they're generated and can propose creating/updating a contract or product — you review and confirm before anything is saved
- SQLite storage — a single file, easy to back up, no separate database service
- Opt-in modules: enable Travel, Home, Vehicles, Inventory, and/or Wealth at first-run setup, or toggle from Settings later

## Screenshots

*(Sample data shown — not a real account.)*

| Dashboard | Contracts |
| --- | --- |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Contracts list](docs/screenshots/contracts-list.png) |

| Add, from any page |
| --- |
| ![Add sheet](docs/screenshots/add-sheet.png) |

| Contract detail | Travel — trips |
| --- | --- |
| ![Contract detail](docs/screenshots/contract-detail.png) | ![Travel list](docs/screenshots/travel-list.png) |

| Trip detail | Vehicles |
| --- | --- |
| ![Trip detail](docs/screenshots/trip-detail.png) | ![Vehicles list](docs/screenshots/vehicles-list.png) |

| Vehicle detail | Properties |
| --- | --- |
| ![Vehicle detail](docs/screenshots/vehicle-detail.png) | ![Properties](docs/screenshots/home-list.png) |

| Property detail | Settings — modules |
| --- | --- |
| ![Property detail](docs/screenshots/property-detail.png) | ![Settings — modules](docs/screenshots/settings-modules.png) |

_The property detail screenshot was captured without network access, so it doesn't show the map. The page shows a map once a property's address has been geocoded and the tile server can be reached._

| Spending | Contract — linked tenancy |
| --- | --- |
| ![Spending](docs/screenshots/spend.png) | ![Contract — linked tenancy](docs/screenshots/contract-rental-link.png) |

| My account | Household settings |
| --- | --- |
| ![My account](docs/screenshots/settings-personal.png) | ![Household settings](docs/screenshots/settings-household-tab.png) |

| Settings — Reminders & channels | Settings — reminder schedule |
| --- | --- |
| ![Settings — Reminders & channels](docs/screenshots/settings-reminders.png) | ![Settings — reminder schedule](docs/screenshots/settings-reminders-schedule.png) |

| Turn on reminders | Sign in |
| --- | --- |
| ![Turn on reminders](docs/screenshots/turn-on-reminders.png) | ![Sign in](docs/screenshots/sign-in.png) |

| Settings — Members | Settings — AI & privacy |
| --- | --- |
| ![Settings — Members](docs/screenshots/settings-household.png) | ![Settings — AI & privacy](docs/screenshots/settings-ai.png) |

| Two-factor setup | Two-factor recovery codes |
| --- | --- |
| ![TOTP setup](docs/screenshots/settings-totp-setup.png) | ![TOTP recovery codes](docs/screenshots/settings-totp-codes.png) |

| Forgot password | Upload documents |
| --- | --- |
| ![Forgot password](docs/screenshots/forgot-password.png) | ![Upload documents](docs/screenshots/import.png) |

| Documents | AI Assistant |
| --- | --- |
| ![Documents](docs/screenshots/documents.png) | ![Assistant](docs/screenshots/assistant.png) |

| AI Assistant — side panel | |
| --- | --- |
| ![The Assistant docked beside the Contracts page](docs/screenshots/assistant-panel.png) | |

| Mobile — dashboard | Form validation error |
| --- | --- |
| ![Mobile dashboard](docs/screenshots/mobile-dashboard.png) | ![Form validation error](docs/screenshots/error-state-form.png) |

| Documents — MCP imports | Quick check |
| --- | --- |
| ![Documents — MCP imports](docs/screenshots/mcp-imports.png) | ![Quick check](docs/screenshots/quick-check.png) |

| Settings — security log | Upcoming |
| --- | --- |
| ![Settings — security log](docs/screenshots/settings-security.png) | ![Upcoming](docs/screenshots/upcoming.png) |

| Warranties | Contract — renew |
| --- | --- |
| ![Warranties](docs/screenshots/products-list.png) | ![Contract — renew](docs/screenshots/contract-renew.png) |

| Dashboard — dark | Contract detail — dark |
| --- | --- |
| ![Dashboard in dark mode](docs/screenshots/dashboard-dark.png) | ![Contract detail in dark mode](docs/screenshots/contract-detail-dark.png) |

| Contracts — dark | Settings — dark |
| --- | --- |
| ![Contracts list in dark mode](docs/screenshots/contracts-list-dark.png) | ![My account in dark mode](docs/screenshots/settings-personal-dark.png) |

| Mobile — contracts | Mobile — contract filters |
| --- | --- |
| ![Contracts list on a phone](docs/screenshots/mobile-contracts.png) | ![The Filters sheet on a phone](docs/screenshots/mobile-contracts-filters.png) |

## Tech stack

Next.js (App Router) + TypeScript, Prisma 7 (SQLite via `@prisma/adapter-libsql`),
NextAuth v5 (credentials + JWT sessions), Tailwind CSS v4, Zod, node-cron.

## Running locally

Requires Node.js 22.19+ (the Docker image uses Node 26).

```bash
npm install
cp .env.example .env
# generate a secret and put it in .env as AUTH_SECRET
openssl rand -base64 32

npx prisma migrate deploy
npm run dev
```

Open <http://localhost:3000> — you'll be sent to `/setup` to create the first
(admin) account. Additional household members can be added from Settings once
you're signed in.

## Self-hosting with Docker

```bash
cp .env.example .env
# edit .env: set AUTH_SECRET (required), and optionally SMTP_*/NTFY_* for reminders
docker compose pull
docker compose up -d
```

This pulls the prebuilt image from
[Docker Hub](https://hub.docker.com/r/jaysbeekay/hearth), published for
`linux/amd64` and `linux/arm64` (Raspberry Pi 4/5 on a 64-bit OS,
Apple-silicon Macs, Ampere/Graviton servers), runs pending
Prisma migrations automatically on container start, and serves the app on
port 3000. The SQLite database (`data/app.db`) and uploaded documents
(`data/uploads/`) live in `./data` on the host, mounted into the container —
back up that directory to back up everything. Copy it with the app stopped
(`docker compose stop`): a copy of `app.db` taken while the app is writing
can be inconsistent. For a copy while it runs, use the built-in database
backups (below) or `sqlite3 data/app.db ".backup backup.db"`. With
`SQLITE_JOURNAL_MODE=WAL`, a stopped-app copy must include `app.db-wal`
and `app.db-shm` alongside `app.db` if they exist.

The app itself runs as an unprivileged user (uid 1000), not root. The
entrypoint briefly starts as root only to take ownership of `./data` — images
before v0.14.0 ran as root, so an existing `./data` is root-owned — and drops
privileges before running migrations or serving anything. That happens
automatically; there's nothing to do on upgrade.

If you'd rather the container never hold root at all, take ownership yourself
and pin the user:

```bash
sudo chown -R 1000:1000 ./data
```

```yaml
services:
  app:
    user: "1000:1000"
```

Published images are pinned to a specific base-image digest and carry an SBOM
and build provenance:

```bash
docker buildx imagetools inspect jaysbeekay/hearth:latest
```

[`docker-compose.yml`](docker-compose.yml):

```yaml
services:
  app:
    image: jaysbeekay/hearth:latest
    ports:
      - "3000:3000"
    environment:
      DATABASE_URL: file:./data/app.db
      UPLOADS_DIR: ./data/uploads
      AUTH_SECRET: ${AUTH_SECRET}
      APP_URL: ${APP_URL:-}
      AUTH_TRUST_HOST: ${AUTH_TRUST_HOST:-}
      # Set to true only behind a reverse proxy that sets X-Forwarded-For.
      # Port 3000 here is reached directly, so leave it unset. See .env.example.
      TRUST_PROXY: ${TRUST_PROXY:-}
      REMINDER_DEFAULT_DAYS: ${REMINDER_DEFAULT_DAYS:-30,14,7,1}
      REMINDER_CRON_SCHEDULE: ${REMINDER_CRON_SCHEDULE:-0 8 * * *}
      SMTP_HOST: ${SMTP_HOST:-}
      SMTP_PORT: ${SMTP_PORT:-587}
      SMTP_SECURE: ${SMTP_SECURE:-false}
      SMTP_USER: ${SMTP_USER:-}
      SMTP_PASSWORD: ${SMTP_PASSWORD:-}
      SMTP_FROM: ${SMTP_FROM:-}
      # Push notifications via ntfy.sh (or a self-hosted instance — see the
      # commented-out "ntfy" service below). Topics on the public ntfy.sh
      # instance are unauthenticated by default and guessable by anyone who
      # knows the name, so pick something long/unguessable (e.g.
      # "hearth-a1b2c3d4e5"), not something like "family-reminders". Set
      # NTFY_TOKEN if your topic is access-controlled.
      NTFY_URL: ${NTFY_URL:-https://ntfy.sh}
      # No default: a shared, guessable topic name on the public ntfy.sh
      # instance is world-readable, so anyone who guesses it receives this
      # household's reminders. Push stays off until you set one.
      NTFY_TOPIC: ${NTFY_TOPIC:-}
      NTFY_TOKEN: ${NTFY_TOKEN:-}
      # Web Push needs no setup; optionally the contact push services see
      # ("mailto:..." or "https://..."). See .env.example.
      VAPID_SUBJECT: ${VAPID_SUBJECT:-}
      CRON_SECRET: ${CRON_SECRET:-}
      DISABLE_INTERNAL_SCHEDULER: ${DISABLE_INTERNAL_SCHEDULER:-}
      MCP_TOKEN: ${MCP_TOKEN:-}
      MCP_TOKENS: ${MCP_TOKENS:-}
      MCP_IMPORT_LABELS: ${MCP_IMPORT_LABELS:-}
      OLLAMA_BASE_URL: ${OLLAMA_BASE_URL:-}
      OLLAMA_MODEL: ${OLLAMA_MODEL:-}
      # Optional: route AI provider calls through a local agent-firewall proxy
      # (e.g. the commented-out "pipelock" service below) — see .env.example.
      AI_EGRESS_PROXY_URL: ${AI_EGRESS_PROXY_URL:-}
      AI_EGRESS_PROXY_CA_CERT: ${AI_EGRESS_PROXY_CA_CERT:-}
      BARCODE_LOOKUP_ENABLED: ${BARCODE_LOOKUP_ENABLED:-}
      BARCODE_LOOKUP_API_KEY: ${BARCODE_LOOKUP_API_KEY:-}
      MAP_TILE_URL: ${MAP_TILE_URL:-}
      MAP_TILE_ATTRIBUTION: ${MAP_TILE_ATTRIBUTION:-}
      MAP_TILE_SUBDOMAINS: ${MAP_TILE_SUBDOMAINS:-}
      ENCRYPTION_KEY: ${ENCRYPTION_KEY:-}
      # Optional gate on first-run setup — see .env.example.
      SETUP_TOKEN: ${SETUP_TOKEN:-}
      BACKUP_CRON_SCHEDULE: ${BACKUP_CRON_SCHEDULE:-0 3 * * *}
      BACKUP_RETENTION_COUNT: ${BACKUP_RETENTION_COUNT:-7}
      BACKUP_S3_ENDPOINT: ${BACKUP_S3_ENDPOINT:-}
      BACKUP_S3_REGION: ${BACKUP_S3_REGION:-auto}
      BACKUP_S3_BUCKET: ${BACKUP_S3_BUCKET:-}
      BACKUP_S3_ACCESS_KEY_ID: ${BACKUP_S3_ACCESS_KEY_ID:-}
      BACKUP_S3_SECRET_ACCESS_KEY: ${BACKUP_S3_SECRET_ACCESS_KEY:-}
      BACKUP_S3_FORCE_PATH_STYLE: ${BACKUP_S3_FORCE_PATH_STYLE:-false}
      BACKUP_SFTP_HOST: ${BACKUP_SFTP_HOST:-}
      BACKUP_SFTP_PORT: ${BACKUP_SFTP_PORT:-22}
      BACKUP_SFTP_USERNAME: ${BACKUP_SFTP_USERNAME:-}
      BACKUP_SFTP_PASSWORD: ${BACKUP_SFTP_PASSWORD:-}
      BACKUP_SFTP_PRIVATE_KEY: ${BACKUP_SFTP_PRIVATE_KEY:-}
      BACKUP_SFTP_REMOTE_PATH: ${BACKUP_SFTP_REMOTE_PATH:-/backups}
      BACKUP_SFTP_HOST_KEY_FINGERPRINT: ${BACKUP_SFTP_HOST_KEY_FINGERPRINT:-}
      # Local backups land inside ./data, which is already mounted below —
      # no separate volume needed for this destination to be persisted.
      BACKUP_LOCAL_PATH: ${BACKUP_LOCAL_PATH:-}
    volumes:
      - ./data:/app/data
      # With the pipelock service below and TLS interception on, also mount
      # its CA certificate and set AI_EGRESS_PROXY_CA_CERT: /app/pipelock-ca.pem
      # - ./pipelock/ca.pem:/app/pipelock-ca.pem:ro
    restart: unless-stopped

  # Optional: self-host ntfy instead of relying on the public ntfy.sh
  # instance. Uncomment this service, set NTFY_URL: http://ntfy:80 above,
  # and subscribe to your topic in the ntfy app pointed at this server
  # instead of ntfy.sh.
  # ntfy:
  #   image: binwiederhier/ntfy
  #   command: serve
  #   ports:
  #     - "8080:80"
  #   volumes:
  #     - ./data/ntfy:/var/cache/ntfy
  #   restart: unless-stopped

  # Optional: run Pipelock (https://github.com/pipelab-org/pipelock), an
  # open-source agent firewall, in front of Hearth's outbound AI provider
  # traffic. Hearth uses it as a forward proxy. Set up ./pipelock first (see
  # README "Routing AI traffic through an agent firewall"), uncomment this
  # service and set AI_EGRESS_PROXY_URL: http://pipelock:8888 above.
  # pipelock:
  #   image: ghcr.io/luckypipewrench/pipelock:3.7.1@sha256:20402f0df5d2fb3ef50dadd8f70f758b49d878c3d90b2797eaadcb0f2f0c2ebd
  #   command: run --config /config/pipelock.yaml --listen 0.0.0.0:8888
  #   volumes:
  #     - ./pipelock:/config:ro
  #   restart: unless-stopped
```

Values not set in `.env` fall back to the defaults shown above (most
features simply stay disabled until configured).

The image is built and pushed to Docker Hub automatically by
[`.github/workflows/docker-publish.yml`](.github/workflows/docker-publish.yml)
**on a release** — a `vX.Y.Z` tag push, tagged both `latest` and `vX.Y.Z` —
not on every push to `main`, so `:latest` always matches a real, tagged
release and its CHANGELOG entry rather than whatever most recently merged.
That same workflow also pushes this README to Docker Hub as the
repository's overview, so the two stay in sync. To build from source
instead of pulling, run `docker build -t jaysbeekay/hearth:local .` and
change `image:` in `docker-compose.yml` to that tag.

### Locked out of your own Hearth?

If nobody can sign in as an admin and email isn't set up, make a password
reset link on the server itself. With Docker Compose, from the folder that
holds `docker-compose.yml`:

```bash
docker compose exec app node scripts/reset-password.mjs                  # lists the admin accounts
docker compose exec app node scripts/reset-password.mjs you@example.com  # prints a reset link
```

Without Compose, use `docker exec <container> node scripts/reset-password.mjs …`.
Without Docker, or in a host's own shell such as Render's, run
`node scripts/reset-password.mjs …` from the app's folder. It works for any
account, while Hearth is running.

- The link works once, for 30 minutes, and cancels earlier reset links for
  that account. If `APP_URL` is unset or points at localhost, only the path is
  printed: add it to the address you open Hearth at.
- Using the link signs out every device and removes the account's passkeys.
- Two-factor authentication stays on. If you've lost your authenticator and
  recovery codes too, add `--disable-2fa` to turn it off straight away.
- Each use is recorded in Household settings → Security. Versions of Hearth
  before this command can't read that entry, so if you go back to one after
  using it, that page won't load until you update again.
- Anyone who can run the command already has full control of the server and
  its data.

## Why not serverless (Vercel, Netlify, Workers)?

Hearth is built to run as a single long-lived container that owns its own
disk. That's a deliberate trade for a self-hosted household app — your data
stays in one directory you can back up — but it rules out serverless hosting:

- The database is **SQLite on the local filesystem**. Serverless functions get
  an ephemeral disk and can't share one file between concurrent invocations.
- **Uploaded documents** are written to `UPLOADS_DIR` on that same disk.
- The reminder, backup and price-refresh **schedulers use `node-cron`**, which
  needs a process that stays alive between requests.
- Document extraction **shells out to `pdftotext`, `pdftoppm` and `tesseract`**,
  OS packages installed in the image.

`vercel.json` sets `git.deploymentEnabled: false` so Vercel doesn't attempt a
build it can't complete. Use Docker (above), or any host that gives you a
persistent volume and a long-running process. Vercel's container runtime and
Blob storage were re-checked in October 2026 and don't change this; see
[`docs/deployment/one-click.md`](docs/deployment/one-click.md) for the details
and the follow-up issues that would.

## Locking down access with nginx + mTLS

Since this app stores sensitive personal/financial data, you can put it
behind nginx with mutual TLS (mTLS): nginx terminates HTTPS and requires
every client to present a certificate signed by your own private CA, so
anyone without an issued certificate is rejected before the request ever
reaches the app — there's no app-level login page to even attack.

An example nginx server block is in
[`deploy/nginx/hearth-mtls.conf.example`](deploy/nginx/hearth-mtls.conf.example).
It expects the app reachable at `127.0.0.1:3000`, so bind the container's
port to localhost only in `docker-compose.yml` rather than publishing it
on all interfaces:

```yaml
    ports:
      - "127.0.0.1:3000:3000"
```

(If nginx runs in a different container/host than Docker, instead put
the app on a shared Docker network and remove the host port mapping
entirely, proxying to the service name instead of `127.0.0.1`.)

**1. Create a private CA** (once) — this signs client certificates, and is
separate from your server's TLS certificate (e.g. from Let's Encrypt):

```bash
openssl genrsa -out ca.key 4096
openssl req -x509 -new -nodes -key ca.key -sha256 -days 3650 \
  -subj "/CN=Hearth Client CA" -out client-ca.crt
```

Copy `client-ca.crt` to the path referenced by `ssl_client_certificate` in
the nginx config. Keep `ca.key` somewhere safe and offline — it's what
lets you issue new client certificates later.

**2. Issue a client certificate** for each person/device allowed to connect:

```bash
openssl genrsa -out client.key 4096
openssl req -new -key client.key -subj "/CN=your-name" -out client.csr
openssl x509 -req -in client.csr -CA client-ca.crt -CAkey ca.key \
  -CAcreateserial -out client.crt -days 825 -sha256

# Bundle into a .p12 to import into a browser or OS keychain
openssl pkcs12 -export -out client.p12 -inkey client.key -in client.crt \
  -certfile client-ca.crt
```

Import `client.p12` into the browser/device that should have access (it
will prompt for the certificate when visiting the site). Revoking access
for a device is just not reissuing/renewing its certificate, or maintaining
a CRL if you need to revoke before expiry.

**3. Set these env vars** so the app behaves correctly behind a reverse
proxy:

```bash
APP_URL=https://hearth.example.com
AUTH_TRUST_HOST=true   # required so NextAuth trusts the proxied Host header
TRUST_PROXY=true       # sign-in limits key on the address your proxy puts in X-Forwarded-For
```

## Querying contracts from an LLM (MCP)

The app can expose a read-only [MCP](https://modelcontextprotocol.io) server
at `/api/mcp` so a local LLM agent — e.g. [Ollama](https://ollama.com) running
a tool-calling model like Hermes — can answer questions about your household
data in natural language ("what's renewing this month?", "how much am I
spending on insurance?", "what's my net worth?").

It's disabled by default. Set `MCP_TOKEN` in `.env` (any long random string,
e.g. from `openssl rand -base64 32`) to enable it — requests must send it as
`Authorization: Bearer <token>`. With neither `MCP_TOKEN` nor `MCP_TOKENS`
(below) set, the endpoint 404s, same as `CRON_SECRET`/`/api/cron`.

To give each client its own token, set `MCP_TOKENS` instead of (or as well
as) `MCP_TOKEN`: a comma-separated list of `label:token` pairs, e.g.
`MCP_TOKENS="claude-code:<token>,ollama:<token>"`. Labels are letters,
digits, `-` and `_`. Labels and tokens must both be unique (`default` is
reserved for `MCP_TOKEN` when it's set); a repeated label or token is ignored. Removing one entry revokes that client without touching
the others; restart the container after any change. The server log records
one line per tool call naming the label (`[mcp] claude-code called
whats_due from <address>`), without the call's arguments.

By default the server is read-only — no tool ever modifies data or returns
account credentials or uploaded document file contents (only document
metadata: filename, type, size), and every read tool carries the MCP
`readOnlyHint` annotation. Tokens you grant the import scope can also
propose new records, which wait for a household member's approval (see
"Importing records over MCP" below). Contracts and products are always exposed; the rest mirror
whichever optional modules (Travel, Vehicles, Home, Inventory, Wealth) this
household has enabled, same as the in-app AI Assistant — disable a module and
its tool disappears on the next connection.

| Tool | Purpose |
| --- | --- |
| `list_contracts` | List contracts, optionally filtered by status and/or category. Each carries its Due entries (`due`) and `state`. |
| `get_contract` | Full details for one contract by id, including document metadata. |
| `search_contracts` | Case-insensitive search across title, provider, contract number, and notes. |
| `upcoming_renewals` | Contracts with a Due entry (notice deadline, then end date) within N days (default 30), soonest first. |
| `spend_summary` | Estimated monthly spend across active contracts, total and per category, converted to one currency like the dashboard. Takes an optional ISO 4217 `currency`; over MCP it defaults to the household currency (Household settings), or the first admin's preferred currency until one is set. May fetch current exchange rates (Yahoo Finance) to convert. |
| `whats_due` | Everything Due within N days (default 30): contracts, warranties and, when enabled, vehicle dates and tenancy lease ends. |
| `list_products` | List tracked products/purchases and warranty status, optionally filtered by search text. Each carries its Due entries (`due`) and `state`. |
| `list_trips` *(Travel)* | List trips with segment count, optionally only ones that haven't ended yet. |
| `list_vehicles` *(Vehicles)* | List vehicles with registration, insurance and service dates, optionally only ones needing attention. Each carries its Due entries (`due`) and `state`. |
| `list_properties` *(Home)* | List properties with rental status, current tenant, and latest valuation. |
| `list_inventory_items` *(Inventory)* | List catalogued household items, optionally filtered by search text. |
| `net_worth` *(Wealth)* | Household net worth: share/crypto, property, and inventory value, with per-holding gain/loss. |

### Security notes

- **A token reads everything the tools expose** — contract numbers, contact
  details, notes, tenant names and rent, net worth — for whoever holds it,
  independent of user roles. Treat it like a household password.
- **Use HTTPS off your LAN.** Over plain `http://` the token and every answer
  travel in cleartext. Reach the endpoint through the HTTPS compose file or
  your reverse proxy, or keep it on the LAN/VPN (e.g. Tailscale).
- **Wrong tokens are throttled** per client address (10 per 15 minutes), and
  each one is recorded in Household settings → Security log as "MCP request with a wrong
  token", plus one "MCP requests throttled" when an address is locked out.
  Those log rows are capped at 30 per 15 minutes across all addresses, so a
  flood can't bury the rest of the log; the last row says logging paused.
  Each valid token is capped at 300 requests per 5 minutes. Counters
  are in memory and reset on restart. The address check runs before the
  token check, so a locked-out address is refused even with a valid token
  until the window passes — put clients that share an address (behind the
  same NAT) on a trusted network.
- **The throttle trusts `X-Forwarded-For` only with `TRUST_PROXY=true`.**
  Then it keys on the header's last entry, the one your proxy added, so a
  value the client sent before it is ignored. The HTTPS compose file's nginx
  overwrites the header and sets `TRUST_PROXY=true`. Without it (the plain
  compose file, where port 3000 is reached directly) the header is ignored
  and every client shares one address, so a higher shared cap applies: 100
  wrong tokens from anywhere in 15 minutes lock out every MCP client until
  the window passes. Use the HTTPS compose file or your own
  proxy, with `TRUST_PROXY=true`, before exposing the endpoint beyond your
  LAN. The counters live in the one Hearth process, so they don't add up
  across replicas; the token, not the throttle, is the security boundary.
- **The import scope adds a review queue, not write access.** A proposal
  can't change or delete anything, but an agent steered by injected text
  could fill the queue with junk or plausible-looking records — read each
  one before approving, and only grant the scope to agents you use for
  importing.
- **Notes are passed to the agent as-is.** The server tells clients to treat
  free-text fields as data, not instructions, but if the same agent also has
  write-capable tools from other servers, keep its confirmations on.

### Importing records over MCP

An agent can help load existing paperwork — say, contracts from a broker's
email or a spreadsheet of purchases — without being able to write anything
itself. Grant the import scope to specific tokens by label:

```bash
MCP_TOKENS="claude-code:<token>,ollama:<token>"
MCP_IMPORT_LABELS="claude-code"   # "default" means MCP_TOKEN
```

Those tokens (and only those) also see these tools:

| Tool | Proposes |
| --- | --- |
| `propose_import_contract` | A contract: title, category, provider, renewal type, plus optional number, dates, cost, contacts and notes. |
| `propose_import_product` | A product/warranty: description, plus optional maker, model, serial, dates, price and notes. |
| `propose_import_inventory_item` *(Inventory)* | An inventory item: label, plus optional category, brand, model, serial, purchase details, location and notes. |

A proposal is validated against the same rules as the app's own form (an
invalid field is reported back to the agent by name) and then **waits in
Documents → Imports**. Nothing is saved until a household member approves
it there; approval re-validates it and creates the record exactly as the
form would, so Due dates and reminders work as usual. Each proposal shows
every field in full, which token proposed it, and a warning when it looks
like a record you already have: a contract with the same contract number,
or the same title and provider; a product or inventory item with the same
serial number, or the same name, maker and model. The same check runs
across the queue itself, so an agent that proposes one contract twice gets
both cards flagged, and a bulk approval creates only the first and skips
the look-alikes (approve one on its own if both are real). Approving never
merges; reject the duplicate instead.

Limits: proposals never link to existing properties, vehicles or warranties
(add the link after approving), documents can't be attached over MCP, each
token can make 100 proposals an hour, and the queue holds at most 200
pending proposals. READONLY members can see the queue but not approve or
reject.

### Connecting a client

The endpoint is a stateless streamable-HTTP MCP server at
`https://<your-host>/api/mcp` (or `http://<host>:3000/api/mcp` on the LAN).

**Claude Code:**

```bash
claude mcp add --transport http hearth https://hearth.example.com/api/mcp \
  --header "Authorization: Bearer <your token>"
```

Run `/mcp` inside Claude Code to check the tools are listed.

**Claude Desktop**, or any agent that only speaks stdio MCP servers (common
for local Ollama tool-calling setups): bridge it with
[`mcp-remote`](https://github.com/geelen/mcp-remote) in
`claude_desktop_config.json` (or your agent's equivalent), then restart it:

```json
{
  "mcpServers": {
    "hearth": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://hearth.example.com/api/mcp",
        "--header",
        "Authorization:${HEARTH_AUTH}"
      ],
      "env": { "HEARTH_AUTH": "Bearer <your token>" }
    }
  }
}
```

Keeping the header value in `env` avoids argument-quoting problems with the
space in it. `mcp-remote` refuses plain `http://` to anything but localhost
unless you add `--allow-http`.

**OpenAI Codex CLI** speaks streamable HTTP natively and reads the token from
an environment variable (it adds the `Bearer ` prefix itself, so the variable
holds just the token):

```bash
export HEARTH_MCP_TOKEN="<your token>"
codex mcp add hearth --url https://hearth.example.com/api/mcp \
  --bearer-token-env-var HEARTH_MCP_TOKEN
```

or the equivalent in `~/.codex/config.toml`:

```toml
[mcp_servers.hearth]
url = "https://hearth.example.com/api/mcp"
bearer_token_env_var = "HEARTH_MCP_TOKEN"
```

**Open WebUI** (v0.6.31 or later) supports MCP over streamable HTTP natively.
As an admin, open Household settings → Integrations, and under External Tool
Servers add a connection with Type **MCP (Streamable HTTP)**, the Hearth URL,
and Auth **Bearer** with your token in the Key field (leaving Key empty sends
an empty header and Hearth answers 401). If Open WebUI runs in Docker on the
same host as Hearth, use `http://host.docker.internal:3000/api/mcp` rather
than `localhost`. Any Open WebUI user the tool server is made available to
can read the household data Hearth exposes, so check its access settings and
give it its own `MCP_TOKENS` entry so you can revoke it separately.

**ChatGPT** (custom connectors in developer mode) isn't supported yet. Its
connectors authenticate with OAuth or not at all, and can't send a static
bearer token, which is the only auth Hearth accepts. Don't work around this by
exposing `/api/mcp` without a token. It also needs a publicly reachable HTTPS
URL.

**Other HTTP clients** use a config block like:

```json
{
  "mcpServers": {
    "hearth": {
      "url": "https://hearth.example.com/api/mcp",
      "headers": { "Authorization": "Bearer <your token>" }
    }
  }
}
```

To test by hand, send JSON-RPC with both `Accept` types the transport
requires:

```bash
curl -s -X POST https://hearth.example.com/api/mcp \
  -H "Authorization: Bearer $MCP_TOKEN" -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

## Auto-filling fields from a document

When adding a new contract, you can upload a document first (PDF or photo of
a bill/policy/lease) and the form fields — provider, contract/policy number,
start/end dates, cost, billing frequency, contact details — fill in
automatically. Review and correct anything before saving; the document is
attached to the contract once you do.

The same applies when adding a new product: upload its invoice and fields
like product name, manufacturer, vendor, serial number, purchase date, and
price fill in automatically. A separate photo upload (no auto-fill) is also
available so you can keep a picture of the item itself.

Extraction runs entirely locally, in two stages:

1. **Text extraction**: PDFs with a text layer are read directly
   (`pdftotext`); scanned PDFs and photos are rasterized and OCR'd
   (`pdftoppm` + `tesseract`). Word docs (`.doc`/`.docx`) are attached as-is
   without auto-fill — there's no plain-text layer to extract from those
   formats the same way.
2. **Field extraction**: regex/label heuristics try to pick out dates,
   amounts, account/policy numbers, and contact details from the extracted
   text. If they miss something important (see "When a document is sent"
   below) and `OLLAMA_BASE_URL`/`OLLAMA_MODEL` are set, the text is sent to
   your Ollama server with a prompt asking it to return the same fields as
   JSON. Its answers fill the gaps and replace the rules' guesses, but not a
   value the rules read next to a clear label.

The Ollama fallback is optional and off by default (heuristics-only). If
your app container can't resolve `localhost` to your host machine's Ollama
instance, point `OLLAMA_BASE_URL` at the host's LAN IP or
`http://host.docker.internal:11434` instead. No document text or extracted
fields are ever sent anywhere else — only to the Ollama server you configure,
or to a cloud AI provider you've explicitly opted into below.

### Searching inside documents

Search also finds a document by a word inside it: Contract documents,
Warranty invoices, the Inbox, and the documents on Service records,
Maintenance records, Trip segments, Rental statements and Trades. Inventory
item documents are found by filename. A Document with several versions
shows once, as its latest version, or as an older version (saying so) when
only that one matches. The same local text extraction
(stage 1 above) runs in the background on each PDF or image when it's
uploaded; nothing is sent anywhere. Documents filed before this existed are
worked through by a background catch-up, 25 at a time, when the server
starts and then every hour until none are left. It runs at a lower priority
than every other background job, so a Reminder check or backup is at most
queued behind the one extraction already running, and `POST /api/cron`
leaves it to the server's own job runner.

Without `pdftotext`, `pdftoppm` and `tesseract` (the Docker image has them)
documents are still found by filename. One that needed a missing tool is
picked up again once that tool is installed (for a PDF, once `pdftoppm` and
`tesseract` are). A document that ran fine but had no text, or kept failing,
isn't retried.

Rolling back to a release from before this: older builds ignore the new
columns, and any text-extraction jobs still queued for these record types
end as failed jobs, which is harmless; upgrading again picks those documents
up. To remove the columns as well, first drop the five `fts_*_documents_au`
triggers that mention `extractedText` (or re-create them from
`20260828000000_add_document_search_fts`), since SQLite won't drop a column
a trigger uses.

## Bring your own AI key

An admin can optionally connect the household's own API key for a cloud AI provider —
Anthropic Claude, Google Gemini, or OpenAI — from **Household settings → AI &
privacy** (admin only). When configured, it's used as a third extraction stage: if the
local heuristics miss something important in an uploaded document, the document's
raw bytes (PDF or photo, not the OCR'd text) are sent directly to your chosen
provider's API using your key, which generally extracts fields far more
accurately than local OCR + heuristics, especially for unusual layouts. This
takes priority over the Ollama fallback when both are configured. As with the
existing auto-fill flow, extracted fields are only suggestions — you still
review and correct them before saving.

**When a document is sent.** Each scan is sent if any of these is true:

- the built-in rules found fewer than two details
- a contract, warranty or lease has no end date
- a warranty has no description

A missing title, or an item's missing name, is filled in when a document is
sent, but doesn't send it by itself: the built-in rules can't read those.

Opening the Inbox scans the documents waiting there. Hearth saves each answer
in its database until the document is filed or discarded, so it's sent at most
once for each type you try. It's sent again only if the request failed, or if
you choose **Repeat scan**. Your provider may charge each time. Nothing is sent
when no provider is configured.

This requires the server to have `ENCRYPTION_KEY` set (see below); each user's
key is encrypted at rest (AES-256-GCM) and is never displayed back after
saving. Leave it unset to hide this section entirely and keep extraction
fully local/self-hosted. Word docs (`.doc`/`.docx`) aren't supported by this
path either, for the same reason local OCR skips them.

## Routing AI traffic through an agent firewall (optional)

Document extraction and the household chat assistant both send content to an
AI provider — your configured cloud provider, or a local Ollama server — and
read its response back. A document or a tool result is untrusted input by
the time it reaches the model (the extraction prompts and the assistant's
system prompt are already hardened against it, see "Security notes" below),
so as defense in depth you can route that outbound traffic through a local
agent firewall that inspects it for injection and credential/data
exfiltration attempts before it leaves the network.

Set `AI_EGRESS_PROXY_URL` to an HTTP forward proxy, e.g.
[Pipelock](https://github.com/pipelab-org/pipelock), an open-source agent
firewall, and every provider call (Anthropic, Gemini, OpenAI, OpenRouter and
Ollama, for extraction and the Assistant) goes out through it. Nothing else
Hearth sends uses it. Leave it unset to call providers directly; this is off
by default. Direct calls ignore `HTTP_PROXY`, `HTTPS_PROXY` and
`NODE_USE_ENV_PROXY`, so if Hearth can only reach the internet through a proxy,
set that proxy here.

How much the proxy sees depends on TLS interception:

- **Without it**, an https call is an opaque tunnel. The proxy sees only the
  hostname, so it can allow or block providers but can't read prompts or
  documents. Plain-http Ollama is always readable.
- **With it**, the proxy decrypts and scans request and response bodies, for
  example blocking a request that carries a cloud access key. Hearth must
  trust the proxy's CA: set `AI_EGRESS_PROXY_CA_CERT` to its certificate.
  Hearth trusts that CA for AI provider calls only.

The proxy sees everything it mediates, including your provider API keys.
Only point this at a proxy you run and trust.

### Pipelock with Docker Compose

`docker-compose.yml` has a commented-out `pipelock` service, pinned to a
tested release (3.7.1). From the directory holding `docker-compose.yml`:

```bash
IMG=ghcr.io/luckypipewrench/pipelock:3.7.1
mkdir -p pipelock
docker run --rm "$IMG" generate config --preset balanced > pipelock/pipelock.yaml
# Only for body scanning: create a CA in ./pipelock
docker run --rm -u "$(id -u)" -e PIPELOCK_HOME=/config -v "$PWD/pipelock:/config" "$IMG" tls init
chmod 644 pipelock/ca.pem   # Hearth reads the certificate; the key stays 600
```

Then edit `pipelock/pipelock.yaml`:

- `forward_proxy.enabled: true`. This is required: Hearth uses Pipelock as a
  forward proxy, not its `/fetch` endpoint, which only accepts GET.
- For body scanning: `tls_interception.enabled: true`,
  `ca_cert: /config/ca.pem`, `ca_key: /config/ca-key.pem`. Then mount
  `./pipelock/ca.pem` into Hearth and set
  `AI_EGRESS_PROXY_CA_CERT=/app/pipelock-ca.pem` (the line is in the compose
  file). Hearth reads the CA once at startup, so restart Hearth after
  regenerating or rotating it.
- If Ollama runs on your network, add its address to `ssrf.ip_allowlist`
  (e.g. `- 192.168.1.20/32`). Pipelock blocks private addresses by default,
  which would break Ollama.

Uncomment the service, set `AI_EGRESS_PROXY_URL=http://pipelock:8888`, and
run `docker compose up -d`. Blocks and warnings show in
`docker compose logs pipelock`.

What to expect with the `balanced` preset:

- Your provider key reaching its own provider is allowed. A known secret
  pattern in a request body, such as an AWS access key, is blocked with a
  403, and Hearth treats it like a failed provider call.
- Base64 document uploads log high-entropy warnings but aren't blocked.
  Body scanning adds a few seconds per document.
- The `strict` preset only lets through hosts in `api_allowlist`. Its
  default list has `*.anthropic.com` and `*.openai.com`, so add
  `generativelanguage.googleapis.com`, `openrouter.ai` and your Ollama host
  if you use them.

Pipelock's own documentation lists its limits: no body scanning without TLS
interception, encoded or split data can get past `balanced`, and very large
responses are only partly inspected. Treat it as one more layer, not a
guarantee. See
[`docs/security/prompt-injection.md`](docs/security/prompt-injection.md).

### Pipelock in front of the MCP server

The MCP server (`/api/mcp`) returns household record text, which can carry
injected instructions, to an external agent. Whoever runs that agent can put
Pipelock's MCP proxy between the agent and Hearth so responses are scanned
before the model sees them. Run it on the agent's side; nothing changes in
Hearth. For an MCP client that launches stdio servers:

```bash
# headers.txt holds one line, "Authorization: Bearer <your MCP_TOKEN>", mode 600
pipelock mcp proxy --config pipelock.yaml --header-file headers.txt \
  --upstream https://hearth.example.com/api/mcp
```

Use that command as the server's `command`/`args` in the client's MCP config.
`pipelock mcp proxy --listen 0.0.0.0:8889 --upstream ...` serves an HTTP
endpoint instead. The proxy changes nothing about what the MCP server
offers: ordinary tokens stay read-only, and tokens granted
`MCP_IMPORT_LABELS` can still only propose records for a member to approve.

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

## Database backups

The app can automatically back up its SQLite database offsite, encrypted,
on a schedule. Each backup:

1. Takes a consistent point-in-time snapshot of the live database using
   SQLite's `VACUUM INTO` — the app keeps running normally throughout, and
   nothing is locked or paused.
2. Encrypts the snapshot with AES-256-GCM using `ENCRYPTION_KEY` (the same
   key used for "bring your own AI key", see above) before it ever leaves
   the server.
3. Uploads the encrypted file to a single active destination — **S3-
   compatible object storage** (AWS S3, Backblaze B2, Cloudflare R2, MinIO,
   etc.), **SFTP**, or a **local filesystem path** — chosen from a
   "Backup destination" dropdown in Household settings → Backups. Only one
   destination runs at a time; switching the dropdown doesn't discard the
   other destinations' previously-saved credentials, it just makes them
   inactive.
4. Prunes older backups at the active destination beyond
   `BACKUP_RETENTION_COUNT`.

Backups stay fully disabled until `ENCRYPTION_KEY` is set — there's no way
to write an unencrypted backup, even locally. With encryption configured,
pick a destination and fill in its fields in Household settings → Backups
(`BACKUP_S3_*`, `BACKUP_SFTP_*`, `BACKUP_LOCAL_PATH` env vars just
pre-populate those fields, they don't select the destination). See
[`.env.example`](.env.example) for the full list of backup-related
variables and their defaults.

Backups run on `BACKUP_CRON_SCHEDULE` (default daily at 03:00) via the
same built-in scheduler used for reminders, can be triggered manually from
**Household settings → Backups** (admin only), or triggered externally via
`POST /api/backup` with header `x-cron-secret: <CRON_SECRET>` (same secret
as `/api/cron`; leaving `CRON_SECRET` unset disables both endpoints).
Recent backup runs (destination, status, size, any error) are shown on
that same Settings page.

To restore: decrypt the downloaded file with AES-256-GCM using
`ENCRYPTION_KEY` (the first 12 bytes are the IV, the next 16 are the auth
tag, the rest is the encrypted SQLite database), then replace `data/app.db`
with the decrypted file while the app is stopped. The decrypted file is a
complete database on its own, so if `data/app.db-wal` or `data/app.db-shm`
exist (only under `SQLITE_JOURNAL_MODE=WAL`), delete them too: they belong
to the database being replaced, and SQLite would replay a leftover WAL onto
the restored file. (Restoring a whole-directory copy is different: put back
`app.db` and its `-wal`/`-shm` files together, exactly as copied.)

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
  Cost reviews above). Nothing is expiring and the contract often has no end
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
For an MCP-based agent like Hermes, pair this with the read-only MCP server
above — the webhook tells the agent something is expiring, and `/api/mcp`
lets it look up the details and answer follow-up questions.

If an endpoint is unreachable or returns a non-2xx status, that delivery
is logged as failed and retried the next time the threshold check runs
(same retry semantics as email) — other enabled endpoints still receive
the same event.

## Configuration

All configuration is via environment variables — see [`.env.example`](.env.example)
for the full list with defaults. Notable ones:

| Variable | Purpose |
| --- | --- |
| `AUTH_SECRET` | Required. Signs session JWTs. Generate with `openssl rand -base64 32`. |
| `APP_URL` | The public URL of the app (e.g. `https://hearth.example.com`). Required for passkeys — its hostname becomes the WebAuthn Relying Party ID. Also used in webhook `url` fields and reminder links. Unset by default: until you set it, links are left out of reminder emails and pushes, invitations and calendar feeds are refused, and passkeys stay off. |
| `DATABASE_URL` | SQLite file path, e.g. `file:./data/app.db`. |
| `SQLITE_JOURNAL_MODE` | Optional. `DELETE` (default) or `WAL`. WAL lets pages keep loading while a large write commits. Only turn it on when `./data` is on a local disk: on a NAS share (NFS/SMB) or a Windows folder under WSL2 (`/mnt/c`) it can corrupt the database or stop the app starting. Under WAL the database also keeps `app.db-wal` and `app.db-shm` files; see the backup notes above. Setting `DELETE` again switches an existing database back on the next start. |
| `SMTP_HOST` / `SMTP_USER` | Set both to enable email reminders. |
| `NTFY_TOPIC` | Set to enable push reminders via ntfy. |
| `VAPID_SUBJECT` | Optional. The contact (`mailto:…` or `https://…`) Web Push services see on every push. Defaults to `APP_URL` when that's https, otherwise the first admin's email address. |
| `REMINDER_CRON_SCHEDULE` | When the built-in scheduler checks for expiring contracts (cron syntax, default daily at 08:00). |
| `CRON_SECRET` | Optional. If set, enables `POST /api/cron` (with header `x-cron-secret`) so an external scheduler can run every scheduled job that's due, instead of or alongside the built-in scheduler. See "Running scheduled jobs from an external scheduler" below. |
| `DISABLE_INTERNAL_SCHEDULER` | Optional. Set to `true` to turn off the built-in scheduler when `/api/cron` is called from outside. The job runner keeps running. Without a caller, no scheduled job is queued. |
| `AUTH_TRUST_HOST` | Set to `true` when running behind a reverse proxy (e.g. nginx) — see "Locking down access with nginx + mTLS" above. |
| `TRUST_PROXY` | Set to `true` only when a reverse proxy in front of Hearth sets `X-Forwarded-For` (the HTTPS compose file does). Sign-in, password reset, passkey sign-in and MCP limits then key on the last address in that header, which must be the real client's: if a CDN or another proxy sits in front of yours, make your proxy replace the header with the client address (nginx `realip`), or every client looks like the CDN. Unset, the header is ignored, because a client reaching Hearth directly can write its own; sign-in is then limited per account (50 wrong passwords per 15 minutes; past that the account's sign-in pauses for everyone), password resets per email, and passkey and MCP limits are shared by every client with higher caps. Re-entering the password for a sensitive change has its own per-member limit either way. |
| `MCP_TOKEN` | Optional. If set, enables `GET/POST /api/mcp`, a read-only MCP server for querying contracts from an LLM agent — see "Querying contracts from an LLM (MCP)" above. |
| `MCP_TOKENS` | Optional. Comma-separated `label:token` pairs, one per MCP client, so each can be revoked on its own and is named in the access log. Enables the endpoint like `MCP_TOKEN`; both can be set. |
| `MCP_IMPORT_LABELS` | Optional. Comma-separated token labels (`default` for `MCP_TOKEN`) allowed to propose records for import over MCP. Proposals wait in Documents → Imports for approval. Unset keeps every token read-only. |
| `OLLAMA_BASE_URL` / `OLLAMA_MODEL` | Optional. Set both to enable the local-LLM fallback for document auto-fill when heuristics can't confidently parse a scan — see "Auto-filling fields from a document" above. |
| `AI_EGRESS_PROXY_URL` | Optional. Routes outbound AI provider calls (document extraction and the chat assistant) through a local agent-firewall proxy such as Pipelock, instead of calling the provider directly — see "Routing AI traffic through an agent firewall" above. |
| `BARCODE_LOOKUP_ENABLED` | Optional. Set to `true` to look up a scanned product barcode online and auto-fill its name/manufacturer — see "Barcode scanning for products" above. |
| `BARCODE_LOOKUP_API_KEY` | Optional. A paid UPCitemdb API key for higher-limit barcode lookups, instead of the free keyless trial endpoint. |
| `MAP_TILE_URL` | Optional. Leaflet tile URL template for the Property map, e.g. `https://{s}.tiles.example/{z}/{x}/{y}.png?key=…`. Defaults to OpenStreetMap's standard tiles. The Content-Security-Policy follows the configured host. |
| `MAP_TILE_ATTRIBUTION` | Optional. Attribution HTML for a custom `MAP_TILE_URL`; defaults to the OpenStreetMap credit. |
| `MAP_TILE_SUBDOMAINS` | Optional. Values for `{s}` in `MAP_TILE_URL`, e.g. `abcd`. |
| `ENCRYPTION_KEY` | Optional. Generate with `openssl rand -base64 32`. Set to enable users bringing their own AI provider key for document extraction, and a prerequisite for offsite database backups — see "Bring your own AI key" and "Database backups" above. |
| `BLOCK_PRIVATE_NETWORK_TARGETS` | Optional. Set to `true` to refuse outbound requests (webhooks, ntfy, Ollama) to addresses on your own network. Off by default — LAN IPs and local hostnames are supported destinations. Cloud instance-metadata addresses are always refused either way. |
| `SETUP_TOKEN` | Optional. Generate with `openssl rand -hex 16`. If set, the first-run setup screen also asks for this value, so a server that's reachable before you've created your account can't be claimed by someone else — see "Security notes" below. Ignored once setup is complete. |
| `BACKUP_CRON_SCHEDULE` / `BACKUP_RETENTION_COUNT` | Optional. Schedule (cron syntax, default daily at 03:00) and how many backups to keep per destination (default 7). |
| `BACKUP_S3_*` | Optional. Pre-populates the S3-compatible backup fields (`BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY`, plus `BACKUP_S3_ENDPOINT`/`BACKUP_S3_REGION`/`BACKUP_S3_FORCE_PATH_STYLE` for non-AWS providers) — still requires picking "S3-compatible storage" in the backup destination dropdown under Household settings → Backups to activate it. See "Database backups" above. |
| `BACKUP_SFTP_*` | Optional. Pre-populates the SFTP backup fields (`BACKUP_SFTP_HOST`, `BACKUP_SFTP_USERNAME`, plus `BACKUP_SFTP_PASSWORD` or `BACKUP_SFTP_PRIVATE_KEY`). Set `BACKUP_SFTP_HOST_KEY_FINGERPRINT` (the server's `SHA256:...` fingerprints, comma separated, read on the server with `for key in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf "$key"; done`; list every key type) so backups only go to that server; without it any host key is accepted — still requires picking "SFTP" in the backup destination dropdown to activate it. See "Database backups" above. |
| `BACKUP_LOCAL_PATH` | Optional. Pre-populates the local-filesystem backup path — still requires picking "Local filesystem" in the backup destination dropdown to activate it. See "Database backups" above. |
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

## Security notes

- New users can only be created by an existing admin (Household settings → Members) —
  there's no public registration, since this app stores sensitive personal
  and financial data.
- **First-run setup is a race you can lose.** Until the first account exists,
  `/setup` is reachable by anyone who can reach the server, and whoever
  submits it first becomes the administrator. If the server will be exposed
  before you've registered, set `SETUP_TOKEN` to a random string first — the
  setup screen will then also ask for it. Once an account exists, `/setup`
  redirects away permanently.
- Uploaded documents are stored under generated UUID filenames, never the
  user-supplied name, to prevent path traversal.
- Email/ntfy reminder text is sanitized against header injection.
- Password-reset, invitation and calendar-feed tokens are stored as hashes,
  never in the clear. A calendar feed URL is shown once, when you create it —
  generate a new one if you lose it.
- Failed sign-ins, two-factor codes, recovery codes, password-reset requests
  and passkey challenges are rate-limited, as are the document-extraction and
  assistant endpoints. Limits are per-account and per-address, held in memory,
  and reset when the app restarts.
- Uploaded files are checked by their actual contents, not the type your
  browser claims, before anything is stored or handed to the OCR tools.
- Document AI-extraction prompts and the chat assistant's system prompt both
  explicitly flag attached document/tool content as untrusted data to extract
  from, not instructions to follow, and extracted field values over 300
  characters are dropped rather than passed to the review form — hardening
  against prompt injection embedded in a malicious document. `AI_EGRESS_PROXY_URL`
  (see "Routing AI traffic through an agent firewall" above) adds an optional
  network-level layer on top of this. See
  [`docs/security/prompt-injection.md`](docs/security/prompt-injection.md)
  for which of these defences are enforced and which are only advisory.
- Outbound requests to addresses you configure — webhooks, ntfy, Ollama — are
  checked first, but only against the two things that are never legitimate: a
  non-HTTP(S) scheme, and the cloud instance-metadata addresses. LAN IPs
  (`http://192.168.1.50:8123`) and local hostnames (`homeassistant.local`,
  `ntfy`, `host.docker.internal`, `localhost`) are supported destinations and
  are not blocked, including hosts that aren't resolvable or aren't running
  when you save the setting. Set `BLOCK_PRIVATE_NETWORK_TARGETS=true` if you
  want local destinations refused as well.
- Sessions are revalidated against the database on every request, so removing
  a member or changing their role takes effect immediately rather than
  whenever their session happens to expire. Changing a password signs out
  every device for that account.
- Every response carries a nonce-based Content-Security-Policy plus `nosniff`,
  `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`. HSTS is added
  only when the request already arrived over TLS, so a plain-HTTP LAN
  deployment isn't pinned to an HTTPS endpoint that doesn't exist.
- **Run it over HTTPS.** Session cookies, uploaded documents and invitation
  links all travel in cleartext otherwise. The app logs a warning at startup
  if `APP_URL` isn't HTTPS in production, and the mobile shells refuse plain
  HTTP for anything but `localhost`, `*.local` and `*.home.arpa` — a bare LAN
  IP over `http://` won't connect. Use a reverse proxy with a real
  certificate, a mesh VPN such as Tailscale, or import a private CA from the
  app's connect screen.

See [`PRIVACY.md`](PRIVACY.md) for what data the app handles and where it
goes for each optional integration. Help and the phone app link to the copy on
`main`, so keep it up to date and don't move it.

## Mobile app: standalone unlock

Standalone mode in the iOS/Android shell is a one-time purchase handled by
RevenueCat; connected mode is free. Store products, the RevenueCat project,
where the public SDK keys go, sandbox testing and key rotation are covered in
[`docs/mobile/revenuecat.md`](docs/mobile/revenuecat.md).

Standalone data is stored only on the phone. Nothing is sent to Hearth or any
cloud. On Android, Auto Backup is turned off. On iOS, the database and the
document folders are marked to be left out of iCloud and computer backups
(`BackupExclusionPlugin.swift`); small settings kept in iOS preferences, such
as which modules are shown, can still be in a device backup. Backups are
encrypted files the user exports and keeps (Settings → Back up this phone),
protected by a password that can't be reset.

To set up a new phone in standalone mode:

1. On the old phone, open Settings → Back up this phone and export a backup.
   Save its password in a password manager.
2. Save the `.hearthbackup` file somewhere the new phone can reach: Files,
   iCloud Drive, Google Drive, or send it to yourself.
3. Install Hearth on the new phone and choose **Use on this device**.
4. Buy the standalone unlock, or tap **Restore purchases** if you bought it
   before on the same kind of phone with the same Apple or Google account.
   Moving between iPhone and Android means buying the unlock again.
5. Choose a currency when asked, then choose **Restore from a backup**, pick
   the file and enter its password. The currency in the backup replaces the
   one you chose. The offer shows only while the phone has no records;
   after that, use Settings → Restore from a file.

The backup file restores on either iPhone or Android. Store-listing copy is drafted in
[`docs/mobile/store-listing.md`](docs/mobile/store-listing.md).

## Mobile app: app lock

Standalone mode has an optional app lock (Settings → App lock, off by
default). Hearth then asks for Face ID, a fingerprint or the phone's passcode
when it opens and after a minute in the background, and the app switcher shows
a plain cover. On Android 12 and older this also blocks screenshots of Hearth.

- It hides the screens. It doesn't add encryption: records are encrypted on
  the phone with or without it.
- Reminder notifications still name the record; how much of them shows on the
  phone's lock screen is set in the phone's own settings.
- "What's due in Hearth" only says that Hearth is locked, even just after you
  unlocked it (see below).
- If the phone's passcode is removed, Hearth opens without asking and says so,
  and locks again once a passcode is set.
- Connected mode isn't covered.

The code is in `ios/App/App/AppLockPlugin.swift`, `AppLockPlugin.java` and
`ios-shell/www/app.js`.

## Mobile app: send a file to Hearth

Hearth is offered when another app shares a file, such as
an attachment opened from an email. Choosing it adds the file to Documents →
Inbox, ready to file.

- **Android**: Hearth is in the share sheet for PDFs, photos and Word
  documents, and under "Open with" for PDFs and Word documents.
- **iPhone**: Hearth is listed for the same file types when a file is shared
  or opened from apps that hand over files, such as Mail and Files. It isn't
  in the Photos app's share sheet, which needs a share extension.
- One file at a time. The file goes through the same checks as one picked
  inside Hearth (15MB, and its contents must be a supported type); a file that
  is refused isn't kept. One that couldn't be saved is kept, and Hearth tries
  again when it next opens.
- With app lock on, the file is added after Hearth is unlocked.
- Before a mode is chosen, or on the purchase screen, the file waits, and a
  newer file replaces it.
- In connected mode the file is uploaded to your server's Documents → Inbox,
  by the member signed in on the phone, once they are signed in. The Inbox
  then opens, or is offered on a page with a form or fields, so that nothing typed is
  lost. A file that member already has waiting in the Inbox isn't added a
  second time. The server
  runs the same checks, and a member with read-only access is told the file
  wasn't added. If the upload doesn't get through, the phone keeps the file
  and tries again when Hearth next opens or comes back into view; the message
  has a Discard button for a file that will never get through (a reverse
  proxy's upload limit below 15MB, for example). Only pages on the saved
  server's own address (scheme, host and port) are given the file; on any
  other page, and on an Android WebView too old to say which page is asking,
  the file is dropped (Android says so). Switching the app to another server
  drops a waiting file. The server has to
  be on a version with this feature; an older one leaves the file waiting on
  the phone, without a message.

The code is in `ios/App/App/HearthSharePlugin.swift`,
`ShareReceiverActivity.java`, `SharedInbox.java`, `ios-shell/www/app.js`
(standalone) and `src/lib/nativeShare.ts` (connected).

## Mobile app: Siri and Shortcuts (iOS)

The iOS app (iOS 16 or later) offers four App Shortcuts. They show up in the
Shortcuts app and work from Siri as soon as the app is installed:

| Say | Connected mode opens | Standalone mode opens |
|---|---|---|
| "Add a contract in Hearth" | `/contracts/new` | the add-contract form |
| "Add a product in Hearth" | `/products/new` | the add-warranty form |
| "Show what's due in Hearth" | `/dashboard` | the dashboard |

**"What's due in Hearth"** answers without opening the app, in standalone
mode: what's overdue, then what's due in the next 30 days, up to five by name.
The phone has to be unlocked. In connected mode it says to ask for "Show
what's due in Hearth" instead. While app lock is on it only says "Hearth is
locked. Open Hearth to see what's due.", and the file below isn't kept.

The answer comes from a small file the app writes whenever it opens or a
record changes, with one answer per day for the next month. A day or more
after that, the answer says when it was last updated; after a month it asks
you to open Hearth. The file holds record titles and dates outside the
encrypted database, so iOS keeps it encrypted while the phone is locked, it is
left out of iPhone backups, and it is deleted when you leave standalone mode,
restore a backup or turn on app lock. It stays in the app's own storage: no App Group is needed.

English only. The other shortcuts only open a screen: they never read, say or
save household data. If the app isn't ready for it (still on the mode picker,
standalone not purchased, the server can't be reached, or a form with unsaved
input is open), it just opens the app. They need no SiriKit entitlement, so
they also work in builds signed with a free Apple Personal Team. The code is
in `ios/App/App/HearthIntents.swift`, `IntentsPlugin.swift` and
`DueSummary.swift`.

## Releasing

Releases follow [Semantic Versioning](https://semver.org/), starting at
`0.1.0`, and are tracked in [`CHANGELOG.md`](./CHANGELOG.md) under
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) conventions.

To cut a release:

1. Move the relevant entries from `## [Unreleased]` in `CHANGELOG.md` into a
   new `## [x.y.z] - YYYY-MM-DD` section (bump major for breaking changes,
   minor for features, patch for fixes), and bump `"version"` in
   `package.json` to match. In the same PR, add a short release note at
   `docs/releases/vx.y.z.md`: a few plain bullets for what's new, the main
   fixes and anything a self-hoster must do when upgrading. Merge this to
   `main`.
2. Cut the tag, either:
   - locally: `git tag vx.y.z && git push origin vx.y.z`, or
   - from GitHub Actions: run `release.yml` manually (Actions → Create
     GitHub Release → Run workflow) against `main` with `version` set to
     `x.y.z`. This creates the tag for you, which is useful when a local
     push to the tag isn't possible (e.g. restricted environments).

Cutting the tag creates `release.yml`'s GitHub Release, named `vx.y.z`. Its
body is the short note from `docs/releases/vx.y.z.md`, followed by a link to
the full `CHANGELOG.md` section. If there is no note, the workflow warns and
falls back to the whole CHANGELOG section plus GitHub's generated PR list.

`docker-publish.yml` builds and pushes the image to Docker Hub as
[`jaysbeekay/hearth`](https://hub.docker.com/r/jaysbeekay/hearth), tagged
both `latest` and `vx.y.z`, whenever a `vx.y.z` git tag is pushed — it does
**not** run on an ordinary push to `main`, so `:latest` only ever moves on a
real release. A tag created via `release.yml`'s manual dispatch (rather
than a `git push` of the tag) doesn't trigger tag-push workflows by itself —
GitHub Actions doesn't fire push-triggered workflows for refs created by its
own token (this is why v0.19.2 had no Docker image or Android build). So in
that case `release.yml` dispatches `docker-publish.yml`,
`android-build.yml` and `ios-testflight.yml` against the new tag itself (it has `actions: write` for
this). Pushing the tag locally needs no extra step.

Either way, `release.yml`'s `artifacts` job then waits for the three builds to
finish and checks that the signed `app-release.apk`/`app-release.aab` are
attached to the Release and that `jaysbeekay/hearth:vx.y.z` is on Docker Hub.
A green release run means the artifacts were published; if a build fails, the
release run fails too and its summary links the failed run.

`release.yml` only runs from `main` (manual dispatch) or a pushed `v*` tag,
and validates the version as `x.y.z` or, for a test release, `x.y.z-rc.N`
(N from 1 to 98). A test release is marked as a pre-release on GitHub, so it is
never shown as the latest one, and Docker `latest` doesn't move. Its Android
version code is lower than the final version's, so Google Play accepts both
(`scripts/release-version.sh` works the code out). Any other `v*` tag stops all
four tag workflows before they publish anything.

`android-build.yml` signs **only tag runs** (`refs/tags/v*`) and only if the
signing secrets exist; it then attaches the signed APK/AAB to the release. A
tag run with no signing secrets fails on purpose rather than publish an
unsigned build. If the `PLAY_SERVICE_ACCOUNT_JSON` secret is set, a tag run
also uploads the signed AAB to Google Play's **internal testing** track;
promoting it to closed testing or production is done in the Play Console.
Without the secret that step is skipped. While the Play app is still a draft
(its setup isn't finished, or nothing is published yet) the Play API takes
draft releases only, so set the repository variable `PLAY_RELEASE_STATUS` to
`draft` until then. Google Play takes each version code once, so building
the same tag a second time after a successful upload fails at this step.
That is expected: the APK/AAB are already attached to the release by then.
Any other ref (a branch dispatch, for instance) builds
**unsigned** artifacts, named `hearth-release-apk-unsigned` /
`hearth-release-aab-unsigned`, kept for 7 days. Docker `latest` only moves
when the tag is the highest stable release.

**Re-running an old tag does not pick up fixes.** A workflow run on a tag uses
that tag's own copy of the workflow files, so re-running a release whose
workflows were broken (such as v0.19.2) fails the same way. Cut a new patch
release instead (v0.20.0 was the first built this way).

`android-check.yml` runs the Gradle/R8 release build on pull requests that
touch Android inputs (and weekly, opening an issue if it fails), so breakage
shows up before release.

**One-time owner setup for the `release` environment.** The signing and
Docker Hub jobs run in a GitHub environment named `release` on tag runs:

1. Settings -> Environments -> New environment: `release`.
2. Deployment branches and tags -> Selected branches and tags -> add a tag
   rule `v*`, so only release tags can read its secrets.
3. Move `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
   `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `DOCKERHUB_USERNAME` and
   `DOCKERHUB_TOKEN` into the environment's secrets (and add
   `PLAY_SERVICE_ACCOUNT_JSON` there, if you use the Google Play upload), along with the iOS
   signing and App Store Connect secrets once the first iOS proof run (from
   `main`) has passed — see the iOS doc below.
4. Delete the repository-level copies of those secrets.

Until step 4 the jobs keep working from repo-level secrets. Once done, a
manual `docker-publish.yml` dispatch from `main` can no longer log in to
Docker Hub; run it against a tag.

`ios-testflight.yml` signs the Capacitor shell and uploads it to TestFlight
on every pushed `v*` tag, pre-releases included, with the version taken from
the tag (an `-rc.N` suffix is dropped); a green run
means App Store Connect accepted the upload (processing then takes a few
minutes). It is part of `release.yml`'s `artifacts` job, so a failed iOS
build fails the release run, and a tag created by `release.yml`'s dispatch
gets its iOS build started for it.
See [`docs/deployment/ios-testflight.md`](./docs/deployment/ios-testflight.md)
for the signing and App Store Connect secrets it needs.
For everything else between here and a live App Store listing (enrolment,
the app record, the listing, review and release), see
[`docs/deployment/app-store.md`](./docs/deployment/app-store.md).

## License

Hearth is licensed under the [GNU Affero General Public License v3.0](LICENSE)
(AGPL-3.0-only). You're free to run, study, modify and share it. If you modify
Hearth and let other people use it over a network, you must make your modified
source available to them under the same licence.
