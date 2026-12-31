#!/bin/sh
# Rebuilds the self-hosted demo and replaces its container, which resets it:
# the sample household's dates start from today again, visitors' changes are
# gone and everyone is signed out. Run it once to start the demo, then
# nightly from cron. See docs/deployment/demo.md.
#
# It builds before it replaces anything, so a failed build leaves last
# night's demo running and exits non-zero.
set -eu
cd "$(dirname "$0")"

REPO=https://github.com/jaysbeekay/Hearth.git

# The same .env the compose file reads, for HEARTH_VERSION and DEMO_ADMIN_PASSWORD.
if [ -f .env ]; then
  set -a
  . ./.env
  set +a
fi

if [ -z "${HEARTH_VERSION:-}" ]; then
  HEARTH_VERSION=$(git ls-remote --tags --refs --sort=-v:refname "$REPO" 'v*' |
    sed -n 's|.*refs/tags/\(v[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)$|\1|p' | head -n 1)
fi
if [ -z "$HEARTH_VERSION" ]; then
  echo "[demo-refresh] Couldn't find the latest Hearth release. Set HEARTH_VERSION to a release tag." >&2
  exit 1
fi
export HEARTH_VERSION
# The build reads the maintainer password as a secret; empty leaves that login unusable.
export DEMO_ADMIN_PASSWORD="${DEMO_ADMIN_PASSWORD:-}"
# A new session secret each time: the users are re-created, so every sign-in ends anyway.
AUTH_SECRET=$(openssl rand -base64 32)
export AUTH_SECRET

echo "[demo-refresh] Building the demo from Hearth $HEARTH_VERSION"
# No cache: a cached seed step would keep yesterday's dates.
docker compose build --no-cache --pull
docker compose up -d --force-recreate --wait
echo "[demo-refresh] The demo is up on Hearth $HEARTH_VERSION"
