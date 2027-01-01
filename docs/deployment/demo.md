# Public demo instance

A public demo of Hearth (#553), seeded with a fictional household and reset
every night. It runs at <https://hearth.cjak.com.au> on the maintainer's own
server.

## How it works

- **Seed.** `scripts/demo/seed.ts` writes one household through the app's own
  record commands: two users, every module on, about 10 Contracts and 8
  Warranties, 3 Trips, 2 Properties (one rented), 2 Vehicles, 11 Inventory
  items, 2 portfolios with trades, and 2 PDFs. It ends with the household's
  move to Items, so the demo lists 18 Items, 8 of them with a Warranty. All
  dates are offsets from the day it runs, so the Due list always has overdue
  and due-soon entries.
- **Image.** `docker/demo/Dockerfile` runs the seed at build time and copies
  the database and uploads into `/app/data` of a released Hearth image.
  Nothing demo-specific is added to the public image.
- **Reset.** The container has no volume. Each nightly replacement begins from
  the seed baked into the image, so visitors' changes never last.
  Sign-ins end at each new image too: the users are re-created with new IDs,
  and a session whose user no longer exists is rejected.
- **Nightly build.** `.github/workflows/demo-deploy.yml` runs at 00:30 UTC,
  and again whenever a release's Docker image is published (once turned on,
  see step 4 below). It builds the demo
  image from the latest release, boots it once as a smoke test, and pushes it to
  `ghcr.io/jaysbeekay/hearth-demo`, where the server downloads it. The
  rebuild moves the seed's dates on to the new day. Until a release includes
  the demo files, it builds from `main` instead and says so in the run's
  warnings.

## Logins

| Who | Email | Password |
|---|---|---|
| Visitors (`MEMBER`) | `demo@example.com` | `hearth-demo` |
| Maintainer (`ADMIN`) | `admin@example.com` | the `DEMO_ADMIN_PASSWORD` secret; unusable if it isn't set |

Visitors are never `ADMIN`, so they can't reach users, backups, webhooks or
module settings. A visitor can still change the shared demo password or add
a passkey or TOTP to it, which locks other visitors out until the next reset.

## One-time setup

### 1. Make the image public

After the first workflow run, open the `hearth-demo` package on GitHub (your
profile > Packages > hearth-demo > Package settings) and set its visibility to
**Public**, so the server can pull it without credentials.

### 2. Maintainer login (optional)

Add the Actions secret `DEMO_ADMIN_PASSWORD`. It is passed to the image
build as a BuildKit secret, so the password itself is never stored in the
image. Its bcrypt hash is, though, and the image is public, so use a long
random password (for example `openssl rand -base64 24`) that you use nowhere
else.

### 3. First build

Run **Actions > Demo deploy > Run workflow**. When it has finished, set up the
server as described under "Host it yourself" below, and check that:

- the landing page goes to the login page, not first-run setup;
- `demo@example.com` / `hearth-demo` signs in and the Due list has overdue
  and due-soon entries;
- after running `./refresh.sh` again, a record you added is gone.

To roll back, set `DEMO_IMAGE` in the server's `.env` to an earlier
`ghcr.io/jaysbeekay/hearth-demo:<date>-<sha>` image and run `./refresh.sh`.

### 4. Turn on the nightly build

Once the first build checks out, add the repo variable `DEMO_DEPLOY_AUTO`
with the value `true`. Until then the nightly and release-triggered runs
are skipped, and only manual runs build.

## Host it yourself

To run the demo on a server, use `docker/demo/docker-compose.yml` and
`docker/demo/refresh.sh`.
The server needs an x86 (amd64) processor, 1 GB of memory, Docker with Compose,
and `openssl`. It downloads the image GitHub builds, so run the workflow (step 3
above) and make the image public (step 1) first. Turn on the nightly build
(step 4) once the demo checks out.

Starting with a new Ubuntu server? [demo-server.md](demo-server.md) does all of
this, and the server's own setup, with one command.

1. Copy the two files into a folder on the server, for example
   `/opt/hearth-demo`, and make the script runnable (`chmod +x refresh.sh`).
2. Optional: add a `.env` file next to them. The compose file lists the
   settings: `DEMO_DOMAIN`, `DEMO_PORT`, `DEMO_BIND`, `APP_URL`,
   `AUTH_TRUST_HOST`, `TRUST_PROXY` and `DEMO_IMAGE`. Put a value with spaces
   or a `$` in single quotes.
3. Run `./refresh.sh`. It downloads the newest demo image and replaces the
   container. The demo is then on
   `http://127.0.0.1:3000` (or `DEMO_PORT`), reachable from the server
   itself. Set `DEMO_BIND=0.0.0.0` to open the port to other machines, for
   example on a home network with no reverse proxy.
4. Run it every night from cron (`crontab -e`), here at 02:30:

   ```cron
   30 2 * * * /opt/hearth-demo/refresh.sh >> /var/log/hearth-demo.log 2>&1
   ```

Each run is the reset: the container has no volume, so visitors' changes are
gone, the dates move on to the day the image was built, and everyone is signed
out. It also moves the demo to a new release. The new image is started once on
its own before the container is replaced, so if the download or that start
fails, last night's demo keeps running and the script exits with an error,
which the log shows. It warns when the image is more than two days old. Each
run, failed or not, ends by removing old demo images.

GitHub often starts scheduled runs hours late, so the image can be from the day
before. The maintainer login is unusable unless the image was built with
`DEMO_ADMIN_PASSWORD` (step 2);
`docker exec hearth-demo node scripts/reset-password.mjs admin@example.com`
prints a link that sets a password until the next reset.

The container is named `hearth-demo`: `docker logs hearth-demo` shows its
log and `docker rm -f hearth-demo` stops the demo. `docker compose` commands
in the folder need the values the script sets, so use those two instead.

### HTTPS with a Let's Encrypt certificate

Set `DEMO_DOMAIN` in `.env` to the demo's name, for example
`DEMO_DOMAIN=demo.example.com`, and run `./refresh.sh`. It then also starts
Caddy (`hearth-demo-caddy`), which gets a Let's Encrypt certificate for that
name, renews it, sends `http://` visitors to `https://`, and passes them on
to the demo. `APP_URL`, `AUTH_TRUST_HOST` and `TRUST_PROXY` are set to match
unless `.env` sets them. It needs:

- a DNS record for the name that points at this server;
- ports 80 and 443 reachable from the internet, and free on the server.

The certificate is kept in the `hearth-demo_caddy_data` volume and Caddy
keeps running through the nightly reset, so it isn't requested again each
night. If no certificate arrives, `docker logs hearth-demo-caddy` says why.
`DEMO_DOMAIN` is the bare name, with no `https://` or port. Taking it out of
`.env` stops Caddy at the next run.

If the server already has a reverse proxy, leave `DEMO_DOMAIN` unset, point
that proxy at `127.0.0.1:3000`, and set `APP_URL`, `AUTH_TRUST_HOST=true`
and, when the proxy sets `X-Forwarded-For`, `TRUST_PROXY=true` yourself.
Either way leave `DEMO_BIND` unset, so the plain port can't be reached
around the proxy. The logins and their limits are the ones under Logins
above.

The demo shows what the release it is built from has, so a change to the
sample household appears once a release includes it.

## Run the seed locally

Always against a scratch database, never your real `/data`:

```bash
mkdir -p /tmp/hearth-demo/uploads && touch /tmp/hearth-demo/app.db
DATABASE_URL=file:/tmp/hearth-demo/app.db npx prisma migrate deploy
DATABASE_URL=file:/tmp/hearth-demo/app.db UPLOADS_DIR=/tmp/hearth-demo/uploads \
  npx tsx scripts/demo/seed-cli.ts
```

The script refuses a database that already has users, so it can't seed over
a real household. To build and run the demo image itself:

```bash
docker build -f docker/demo/Dockerfile --build-arg HEARTH_IMAGE=jaysbeekay/hearth:vX.Y.Z -t hearth-demo .
docker run --rm -p 3000:3000 -e AUTH_SECRET="$(openssl rand -base64 32)" hearth-demo
```

Use the release tag that matches your checkout, so the seed and the image's
migrations agree.
