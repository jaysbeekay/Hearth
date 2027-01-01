# Self-hosting Hearth

[Back to the README](../README.md)

## Self-hosting with Docker

```bash
cp .env.example .env
# the defaults are enough to start, except on v0.23.0 and older, which need
# AUTH_SECRET set in .env first
# optionally set SMTP_*/NTFY_* for reminders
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
backups ([below](#database-backups)) or `sqlite3 data/app.db ".backup backup.db"`. With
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

[`docker-compose.yml`](../docker-compose.yml):

```yaml
services:
  app:
    image: jaysbeekay/hearth:latest
    ports:
      - "3000:3000"
    environment:
      DATABASE_URL: file:./data/app.db
      SQLITE_JOURNAL_MODE: ${SQLITE_JOURNAL_MODE:-}
      UPLOADS_DIR: ./data/uploads
      # Blank is fine: the container makes one on first start and keeps it in
      # ./data/auth-secret.
      AUTH_SECRET: ${AUTH_SECRET:-}
      APP_URL: ${APP_URL:-}
      TZ: ${TZ:-}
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
      EMAIL_INGEST_HOST: ${EMAIL_INGEST_HOST:-}
      EMAIL_INGEST_PORT: ${EMAIL_INGEST_PORT:-993}
      EMAIL_INGEST_SECURE: ${EMAIL_INGEST_SECURE:-true}
      EMAIL_INGEST_USER: ${EMAIL_INGEST_USER:-}
      EMAIL_INGEST_PASSWORD: ${EMAIL_INGEST_PASSWORD:-}
      EMAIL_INGEST_MAILBOX: ${EMAIL_INGEST_MAILBOX:-INBOX}
      EMAIL_INGEST_CRON_SCHEDULE: ${EMAIL_INGEST_CRON_SCHEDULE:-*/10 * * * *}
      EMAIL_INGEST_ALLOWED_SENDERS: ${EMAIL_INGEST_ALLOWED_SENDERS:-}
      BARCODE_LOOKUP_ENABLED: ${BARCODE_LOOKUP_ENABLED:-}
      BARCODE_LOOKUP_API_KEY: ${BARCODE_LOOKUP_API_KEY:-}
      MAP_TILE_URL: ${MAP_TILE_URL:-}
      MAP_TILE_ATTRIBUTION: ${MAP_TILE_ATTRIBUTION:-}
      MAP_TILE_SUBDOMAINS: ${MAP_TILE_SUBDOMAINS:-}
      ENCRYPTION_KEY: ${ENCRYPTION_KEY:-}
      # Optional gate on first-run setup — see .env.example.
      SETUP_TOKEN: ${SETUP_TOKEN:-}
      BLOCK_PRIVATE_NETWORK_TARGETS: ${BLOCK_PRIVATE_NETWORK_TARGETS:-}
      GITHUB_CLIENT_ID: ${GITHUB_CLIENT_ID:-}
      GITHUB_CLIENT_SECRET: ${GITHUB_CLIENT_SECRET:-}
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
  # docs/document-scanning-and-ai.md, "Routing AI traffic through an agent
  # firewall"), uncomment this service and set AI_EGRESS_PROXY_URL: http://pipelock:8888 above.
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
[`.github/workflows/docker-publish.yml`](../.github/workflows/docker-publish.yml)
**on a release** — a `vX.Y.Z` tag push, tagged `vX.Y.Z`, and `latest` when it is the highest stable release —
not on every push to `main`, so `:latest` always matches a real, tagged
release and its CHANGELOG entry rather than whatever most recently merged.
That same workflow also pushes the README to Docker Hub as the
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

## Deploy to Render

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/jaysbeekay/Hearth)

1. Click the button, sign in to Render, and approve the Blueprint
   ([`render.yaml`](../render.yaml)). It creates one web service from the Docker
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
5. To update, read [`CHANGELOG.md`](../CHANGELOG.md), then use *Manual Deploy →
   Deploy latest reference*.

## Other Docker hosts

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

[`docs/deployment/one-click.md`](deployment/one-click.md) has the full
assessment of [PikaPods](https://www.pikapods.com/) (which doesn't list Hearth yet), Render and Vercel: costs, where your data lives, and
security notes.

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
build it can't complete. Use Docker ([above](#self-hosting-with-docker)), or any host that gives you a
persistent volume and a long-running process. Vercel's container runtime and
Blob storage were re-checked in October 2026 and don't change this; see
[`docs/deployment/one-click.md`](deployment/one-click.md) for the details
and the follow-up issues that would.

## Locking down access with nginx + mTLS

Since this app stores sensitive personal/financial data, you can put it
behind nginx with mutual TLS (mTLS): nginx terminates HTTPS and requires
every client to present a certificate signed by your own private CA, so
anyone without an issued certificate is rejected before the request ever
reaches the app — there's no app-level login page to even attack.

An example nginx server block is in
[`deploy/nginx/hearth-mtls.conf.example`](../deploy/nginx/hearth-mtls.conf.example).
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

## Database backups

The app can automatically back up its SQLite database offsite, encrypted,
on a schedule. Each backup:

1. Takes a consistent point-in-time snapshot of the live database using
   SQLite's `VACUUM INTO` — the app keeps running normally throughout, and
   nothing is locked or paused.
2. Encrypts the snapshot with AES-256-GCM using `ENCRYPTION_KEY` (the same
   key used for ["bring your own AI key"](document-scanning-and-ai.md#bring-your-own-ai-key)) before it ever leaves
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
[`.env.example`](../.env.example) for the full list of backup-related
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
  (see [Routing AI traffic through an agent firewall](document-scanning-and-ai.md#routing-ai-traffic-through-an-agent-firewall-optional)) adds an optional
  network-level layer on top of this. See
  [`docs/security/prompt-injection.md`](security/prompt-injection.md)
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
  HTTP for anything but `localhost`, `*.local`, `*.home.arpa` and home network
  IP addresses (`10.x.x.x`, `172.16.x.x` to `172.31.x.x`, `192.168.x.x`, and
  IPv6 `fc00::/7`). Before connecting to such an IP address they warn that the
  traffic isn't encrypted; only connect to a server you trust. To get HTTPS,
  use a reverse proxy with a real certificate, a mesh VPN such as Tailscale, or
  import a private CA from the app's connect screen.

See [`PRIVACY.md`](../PRIVACY.md) for what data the app handles and where it
goes for each optional integration. Help and the phone app link to the copy on
`main`, so keep it up to date and don't move it.
