#!/bin/sh
# Rebuilds the self-hosted demo and replaces its container, which resets it:
# the sample household's dates start from today again, visitors' changes are
# gone and everyone is signed out. Run it once to start the demo, then
# nightly from cron. See docs/deployment/demo.md.
#
# It builds the new image and starts it once on its own before it replaces
# anything, so a build or an image that fails leaves last night's demo
# running and exits non-zero.
set -eu
cd "$(dirname "$0")"

REPO=https://github.com/jaysbeekay/Hearth.git

# The same .env the compose file reads, for HEARTH_VERSION and DEMO_ADMIN_PASSWORD.
if [ -f .env ]; then
  set -a
  . ./.env
  set +a
fi

# The newest release whose image is published: a tag exists before its image
# does, and a release whose publish failed never gets one.
if [ -z "${HEARTH_VERSION:-}" ]; then
  for tag in $(git ls-remote --tags --refs --sort=-v:refname "$REPO" 'v*' |
    sed -n 's|.*refs/tags/\(v[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)$|\1|p' | head -n 5); do
    if docker pull -q "jaysbeekay/hearth:$tag" > /dev/null 2>&1; then
      HEARTH_VERSION=$tag
      break
    fi
  done
fi
if [ -z "${HEARTH_VERSION:-}" ]; then
  echo "[demo-refresh] Couldn't find a published Hearth release. Set HEARTH_VERSION to a release tag." >&2
  exit 1
fi
export HEARTH_VERSION
# The build reads the maintainer password as a secret; empty leaves that login unusable.
export DEMO_ADMIN_PASSWORD="${DEMO_ADMIN_PASSWORD:-}"
# A new session secret each time: the users are re-created, so every sign-in ends anyway.
AUTH_SECRET=$(openssl rand -base64 32)
export AUTH_SECRET

# With a domain, Caddy serves the demo over HTTPS with a Let's Encrypt
# certificate, and the demo is told it sits behind that proxy.
if [ -n "${DEMO_DOMAIN:-}" ]; then
  export COMPOSE_PROFILES=https
  export APP_URL="${APP_URL:-https://$DEMO_DOMAIN}"
  export AUTH_TRUST_HOST="${AUTH_TRUST_HOST:-true}"
  export TRUST_PROXY="${TRUST_PROXY:-true}"
fi

echo "[demo-refresh] Building the demo from Hearth $HEARTH_VERSION"
# No cache: a cached seed step would keep yesterday's dates.
docker compose build --no-cache --pull

# Start the new image on its own first, so one that can't start never
# replaces the demo that is running.
docker rm -f hearth-demo-check > /dev/null 2>&1 || true
docker run -d --name hearth-demo-check -e AUTH_SECRET="$AUTH_SECRET" hearth-demo:local > /dev/null
started=
for _ in $(seq 1 45); do
  if docker exec hearth-demo-check wget -q -O /dev/null http://127.0.0.1:3000/api/health 2> /dev/null; then
    started=yes
    break
  fi
  sleep 2
done
if [ -z "$started" ]; then
  docker logs --tail 40 hearth-demo-check >&2 || true
  docker rm -f hearth-demo-check > /dev/null 2>&1 || true
  echo "[demo-refresh] The new demo image didn't start. The demo that was running is left as it is." >&2
  exit 1
fi
docker rm -f hearth-demo-check > /dev/null

docker compose up -d --force-recreate --wait demo
# Caddy, when it is on, is only started or updated: it keeps running through the reset.
docker compose up -d
# Each run leaves the last demo image and its build steps behind. Clear the
# old demo images, and build cache (of any build on this server) over a day old.
docker image prune -f --filter label=hearth.demo=true > /dev/null
docker builder prune -f --filter until=24h > /dev/null
echo "[demo-refresh] The demo is up on Hearth $HEARTH_VERSION"
