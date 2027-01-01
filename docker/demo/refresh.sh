#!/bin/sh
# Downloads the newest demo image and replaces the container, which resets
# the demo: visitors' changes are gone and everyone is signed out. GitHub
# builds that image every night with fresh dates ("Demo deploy" workflow), so
# the server only has to run it. Run this once to start the demo, then
# nightly from cron. See docs/deployment/demo.md.
#
# It starts the new image once on its own before it replaces anything, so a
# download or an image that fails leaves last night's demo running and exits
# non-zero.
set -eu
cd "$(dirname "$0")"

# The same .env the compose file reads.
if [ -f .env ]; then
  set -a
  . ./.env
  set +a
fi
DEMO_IMAGE=${DEMO_IMAGE:-ghcr.io/jaysbeekay/hearth-demo:latest}

# A new session secret each time: the users are re-created, so every sign-in ends anyway.
AUTH_SECRET=$(openssl rand -base64 32)
export AUTH_SECRET

# With a domain, Caddy serves the demo over HTTPS with a Let's Encrypt
# certificate, and the demo is told it sits behind that proxy.
if [ -n "${DEMO_DOMAIN:-}" ]; then
  case "$DEMO_DOMAIN" in
    *[!A-Za-z0-9.-]*)
      echo "[demo-refresh] DEMO_DOMAIN must be a bare host name such as demo.example.com, with no https:// or port." >&2
      exit 1
      ;;
  esac
  export COMPOSE_PROFILES=https
  export APP_URL="${APP_URL:-https://$DEMO_DOMAIN}"
  export AUTH_TRUST_HOST="${AUTH_TRUST_HOST:-true}"
  export TRUST_PROXY="${TRUST_PROXY:-true}"
fi

# Each run leaves the last demo image behind. Clear it on the way out,
# whether the run worked or not.
clean_up() {
  docker rm -f hearth-demo-check > /dev/null 2>&1 || true
  docker image prune -f --filter label=hearth.demo=true > /dev/null 2>&1 || true
}
trap clean_up EXIT
# sh skips the line above when a signal ends it, such as systemd stopping the run.
trap 'exit 1' HUP INT TERM

# If an earlier run was stopped while it replaced the demo, bring that one back first.
docker start hearth-demo > /dev/null 2>&1 || true

echo "[demo-refresh] Downloading $DEMO_IMAGE"
if ! docker pull -q "$DEMO_IMAGE" > /dev/null; then
  # An image built on this server is in no registry. Any other has to be
  # downloaded, or a failed download would pass for a reset.
  case "$DEMO_IMAGE" in
    */*) exit 1 ;;
  esac
  docker image inspect "$DEMO_IMAGE" > /dev/null 2>&1 || exit 1
  echo "[demo-refresh] Using the copy of $DEMO_IMAGE on this server"
fi
built=$(docker image inspect -f '{{.Created}}' "$DEMO_IMAGE" | cut -c 1-10)
echo "[demo-refresh] Starting the image built on $built"
# The sample dates are only as fresh as the image.
if [ $(($(date -u +%s) - $(date -u -d "$built" +%s))) -gt 259200 ]; then
  echo "[demo-refresh] WARNING: that image is more than two days old, so the demo's dates are too. Check the \"Demo deploy\" runs on GitHub." >&2
fi

# Start the new image on its own first, so one that can't start never
# replaces the demo that is running.
docker rm -f hearth-demo-check > /dev/null 2>&1 || true
docker run -d --name hearth-demo-check -e AUTH_SECRET "$DEMO_IMAGE" > /dev/null
started=
# Up to five minutes: a small server can take a few to start it.
deadline=$(($(date +%s) + 300))
while [ "$(date +%s)" -lt "$deadline" ]; do
  if docker exec hearth-demo-check wget -q -T 5 -O /dev/null http://127.0.0.1:3000/api/health 2> /dev/null; then
    started=yes
    break
  fi
  sleep 2
done
if [ -z "$started" ]; then
  docker logs --tail 40 hearth-demo-check >&2 || true
  echo "[demo-refresh] The new demo image didn't start. The demo that was running is left as it is." >&2
  exit 1
fi
docker rm -f hearth-demo-check > /dev/null
# Compose runs this name, so it only ever gets an image that has started.
docker tag "$DEMO_IMAGE" hearth-demo:local

docker compose up -d --force-recreate --wait demo
# Caddy, when it is on, is only started or updated: it keeps running through
# the reset. With no domain, one left from an earlier run is stopped.
if [ -n "${DEMO_DOMAIN:-}" ]; then
  # Newer Caddy releases carry its security fixes. The one already here will do if this fails.
  docker compose pull -q caddy || echo "[demo-refresh] Couldn't check for a newer Caddy; keeping the current one." >&2
  docker compose up -d
else
  docker rm -f hearth-demo-caddy > /dev/null 2>&1 || true
fi
echo "[demo-refresh] The demo is up"
