#!/usr/bin/env bash
# Container smoke test for the Docker image (#518).
#
#   scripts/docker-smoke.sh <image> [<previous-release-image>]
#
# Starts <image> on an empty data volume and checks what a self-hoster relies
# on: migrations apply from scratch, the server answers /api/health, it runs as
# the unprivileged `node` user, the three document-extraction binaries are
# present, every external module the server bundle requires resolves from the
# standalone output (a missed trace only fails at the first request that needs
# it, so nothing else would catch it), pdfkit renders a PDF from its own
# package, and every MCP tool answers without an error result.
#
# With <previous-release-image>, it first starts that image on a second volume
# to create a database the way a current install has one, then starts <image>
# on it, so the upgrade path (pending migrations against an existing DB, with
# its existing ownership) is checked too.
set -euo pipefail

IMAGE="${1:?usage: $0 <image> [<previous-release-image>]}"
PREVIOUS="${2:-}"
PORT="${SMOKE_PORT:-3999}"
MCP_TOKEN="smoke-mcp-token"
WORK="$(mktemp -d)"
CONTAINERS=()

cleanup() {
  for c in "${CONTAINERS[@]}"; do docker rm -f "$c" >/dev/null 2>&1 || true; done
  # The containers chown their data dirs to uid 1000; remove them from inside
  # a container so this works without sudo on the host.
  docker run --rm -v "$WORK:/w" --entrypoint sh "$IMAGE" -c 'rm -rf /w/*' >/dev/null 2>&1 || true
  rm -rf "$WORK" 2>/dev/null || true
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }

start() { # start <name> <image> <data dir>
  local name="$1" image="$2" data="$3"
  mkdir -p "$data"
  docker run -d --name "$name" -p "$PORT:3000" -v "$data:/app/data" \
    -e DATABASE_URL=file:./data/app.db \
    -e UPLOADS_DIR=./data/uploads \
    -e TZ= \
    -e "AUTH_SECRET=${AUTH_SECRET_VALUE-docker-smoke-secret-0123456789abcdef0123}" \
    -e "MCP_TOKEN=$MCP_TOKEN" \
    "$image" >/dev/null
  CONTAINERS+=("$name")
  for _ in $(seq 1 90); do
    if [ "$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT/api/health")" = "200" ]; then
      return 0
    fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$name")" != "true" ]; then
      docker logs "$name" >&2; fail "$name exited during startup"
    fi
    sleep 2
  done
  docker logs "$name" >&2
  fail "$name never answered /api/health"
}

stop() { docker rm -f "$1" >/dev/null; }

mcp() { # mcp <json-rpc body>
  curl -sf -X POST "http://localhost:$PORT/api/mcp" \
    -H "Authorization: Bearer $MCP_TOKEN" -H 'Content-Type: application/json' \
    -H 'Accept: application/json, text/event-stream' -d "$1"
}

# Reads one JSON-RPC response (plain JSON or a single SSE `data:` line) on
# stdin. `tools` prints the tool names from tools/list; `call` prints "ok"
# for a tools/call result, or why it is not one.
mcp_read() { # mcp_read tools|call
  node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const json = s.trim().startsWith("{") ? s : (s.split("\n").find((l) => l.startsWith("data:")) || "data:{}").slice(5);
      const r = JSON.parse(json);
      if (process.argv[1] === "tools") return console.log(r.result.tools.map((t) => t.name).join(" "));
      console.log(!r.result ? "no result" : r.result.isError ? "error: " + JSON.stringify(r.result.content) : "ok");
    });' "$1"
}

check_running_image() { # check_running_image <container>
  local c="$1"

  echo "-- health: $(curl -s "http://localhost:$PORT/api/health")"

  local user
  # The entrypoint execs its way to the server (su-exec, then node), so PID 1
  # is the server process; /proc/1 is owned by its effective user.
  user="$(docker exec "$c" stat -c %U /proc/1)"
  [ "$user" = "node" ] || fail "server runs as '$user', expected node"
  echo "-- server runs as node"

  docker exec "$c" sh -c 'tesseract --version >/dev/null 2>&1 && pdftotext -v >/dev/null 2>&1 && pdftoppm -v >/dev/null 2>&1' \
    || fail "an extraction binary (tesseract, pdftotext, pdftoppm) is missing"
  echo "-- tesseract, pdftotext, pdftoppm present"

  # Every require("x") left in the server bundle must resolve from /app.
  # Allowed misses: `encoding` is an optional peer that node-fetch loads in a
  # try/catch, and the ajv runtime paths are code strings ajv writes into
  # *standalone* validator source, never required by the running server.
  docker exec "$c" node -e '
    const { execSync } = require("child_process");
    const { builtinModules } = require("module");
    const allowed = new Set(["encoding", "ajv-formats/dist/formats"]);
    const found = execSync(String.raw`grep -rhoE "require\(\"[^\".][^\"]*\"\)" /app/.next/server`, { encoding: "utf8" });
    const names = [...new Set(found.split("\n").filter(Boolean).map((s) => s.slice(9, -2)))];
    const missing = names.filter((m) =>
      !builtinModules.includes(m) && !m.startsWith("node:") && !allowed.has(m) && !m.startsWith("ajv/dist/runtime/") &&
      (() => { try { require.resolve(m, { paths: ["/app"] }); return false; } catch { return true; } })());
    if (missing.length) { console.error("unresolvable server externals:", missing); process.exit(1); }
    console.log("-- " + names.length + " server externals resolve");
  ' || fail "the standalone output is missing a module the server requires"

  # PDF export (#523): pdfkit must stay a server external, because a bundled
  # pdfkit loses its .afm font files and every ?format=pdf export returns 500.
  # Check that the server loads it from node_modules (as `require("pdfkit")`,
  # or `import("pdfkit")` since pdfkit 0.20 ships an ESM entry for node), and
  # that it renders a PDF in its standard font from there, loaded the same
  # way the server loads it. (The libsql musl binding needs no check of its
  # own: /api/health above queries the database through it.)
  docker exec -w /app "$c" node -e '
    const fs = require("fs");
    const server = fs.readdirSync("/app/.next/server", { recursive: true })
      .filter((f) => f.endsWith(".js"))
      .map((f) => fs.readFileSync("/app/.next/server/" + f, "utf8"));
    const viaImport = server.some((src) => src.includes("import(\"pdfkit\")"));
    const viaRequire = server.some((src) => src.includes("require(\"pdfkit\")"));
    if (!viaImport && !viaRequire) { console.error("pdfkit is bundled into the server, not loaded from node_modules"); process.exit(1); }
    const load = viaImport ? import("pdfkit").then((m) => m.default) : Promise.resolve(require("pdfkit"));
    load.then((PDFDocument) => {
      const doc = new PDFDocument();
      const chunks = [];
      doc.on("data", (c) => chunks.push(c)).on("end", () => {
        const pdf = Buffer.concat(chunks);
        if (pdf.subarray(0, 4).toString() !== "%PDF") { console.error("pdfkit output is not a PDF"); process.exit(1); }
        console.log("-- pdfkit is external and renders a PDF (" + pdf.length + " bytes)");
      });
      doc.font("Helvetica").text("docker smoke").end();
    }).catch((err) => { console.error(err); process.exit(1); });
  ' || fail "PDF export would fail: pdfkit or its font files are missing"

  mcp '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"docker-smoke","version":"1"}}}' >/dev/null \
    || fail "MCP initialize failed"
  local tools
  tools="$(mcp '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' | mcp_read tools)"
  [ -n "$tools" ] || fail "MCP tools/list returned no tools"
  # A tool that throws (a failed query, a missing module) still comes back as
  # a JSON-RPC result, with `isError: true`, so check that rather than only
  # the presence of `result`.
  local id=10 tool args outcome
  for tool in $tools; do
    case "$tool" in
      get_contract) args='{"id":"docker-smoke-missing"}' ;;
      search_contracts) args='{"query":"docker-smoke"}' ;;
      *) args='{}' ;;
    esac
    id=$((id + 1))
    outcome="$(mcp "{\"jsonrpc\":\"2.0\",\"id\":$id,\"method\":\"tools/call\",\"params\":{\"name\":\"$tool\",\"arguments\":$args}}" \
      | mcp_read call)" \
      || fail "MCP tool $tool returned an unreadable response"
    [ "$outcome" = "ok" ] || fail "MCP tool $tool: $outcome"
  done
  echo "-- MCP tools answer: $tools"

  # Account recovery (#810), as root: docker exec's default user. The server
  # must still be able to write afterwards, so nothing may be left root-owned.
  docker exec "$c" node -e '
    const { DatabaseSync } = require("node:sqlite");
    new DatabaseSync("/app/data/app.db", { timeout: 10000 }).prepare("INSERT OR IGNORE INTO users (id, name, email, passwordHash, role) VALUES (?, ?, ?, ?, ?)")
      .run("smoke", "Smoke", "smoke@example.test", "!", "ADMIN");' || fail "couldn't add a test account"
  local reset
  reset="$(docker exec "$c" node scripts/reset-password.mjs smoke@example.test)" || fail "reset-password failed"
  reset="$(grep -oE '/reset-password/[A-Za-z0-9_-]+' <<<"$reset")" || fail "reset-password printed no link"
  local page
  page="$(curl -sf "http://localhost:$PORT$reset")" || fail "the reset link didn't open"
  grep -q 'id="password"' <<<"$page" || fail "the server doesn't accept the printed reset link"
  local rootfiles
  rootfiles="$(docker exec "$c" find /app/data -user root)" || fail "couldn't check who owns /app/data"
  [ -z "$rootfiles" ] || fail "reset-password left root-owned files in /app/data: $rootfiles"
  # It must act as the database's owner, not root. In a folder only root can
  # write to, that owner can't create SQLite's journal; root could.
  docker exec "$c" sh -c 'mkdir /tmp/rootonly && cp -p /app/data/app.db /tmp/rootonly/ && [ "$(stat -c %U /tmp/rootonly/app.db)" = node ]' \
    || fail "couldn't set up the root-only folder"
  if docker exec -e DATABASE_URL=file:/tmp/rootonly/app.db "$c" node scripts/reset-password.mjs smoke@example.test >/dev/null 2>&1; then
    fail "reset-password kept root privileges"
  fi
  docker exec "$c" sh -c '[ "$(stat -c %U /app/scripts /app/scripts/reset-password.mjs | sort -u)" = root ]' \
    || fail "the server's user can change reset-password.mjs, which runs as root"
  echo "-- reset-password prints a link the server accepts"

  if grep -E "Cannot find module|ENOENT|MODULE_NOT_FOUND" <<<"$(docker logs "$c" 2>&1)"; then
    fail "server log shows a missing file or module"
  fi
}

wait_for_sign_in() { # wait_for_sign_in <container> <when>
  for _ in $(seq 1 20); do
    curl -sf "http://localhost:$PORT/api/auth/csrf" | grep -q csrfToken && return 0
    sleep 2
  done
  docker logs --tail 20 "$1" >&2
  fail "sign-in doesn't work $2"
}

# #1139: with AUTH_SECRET blank, as an untouched .env leaves it, the container
# makes its own, private to the server's user, and keeps it across a restart.
check_generated_secret() { # check_generated_secret <container>
  local c="$1" before after
  [ "$(docker exec "$c" stat -c '%U %a' /app/data/auth-secret)" = "node 600" ] \
    || fail "auth-secret is missing or not private to the server's user"
  before="$(docker exec "$c" cat /app/data/auth-secret)"
  [ "${#before}" -ge 40 ] || fail "the generated secret is too short"
  # Auth.js answers 500 here when it has no secret.
  curl -sf "http://localhost:$PORT/api/auth/csrf" | grep -q csrfToken || fail "sign-in doesn't work with the generated secret"
  docker restart "$c" >/dev/null
  wait_for_sign_in "$c" "after a restart"
  after="$(docker exec "$c" cat /app/data/auth-secret)"
  [ "$before" = "$after" ] || fail "the generated secret changed on restart"
  # A backup restored as root leaves the file root-owned; the start must fix it.
  docker exec "$c" chown root:root /app/data/auth-secret
  docker restart "$c" >/dev/null
  wait_for_sign_in "$c" "after the secret was restored as root"
  # A blank TZ must not reach the server: it would override /etc/localtime.
  # Read as node, the server's own user: root lacks the capability for it here.
  local server_env
  server_env="$(docker exec -u node "$c" cat /proc/1/environ | tr '\0' '\n')" || fail "couldn't read the server's environment"
  grep -q '^AUTH_SECRET=' <<<"$server_env" || fail "couldn't read the server's environment"
  ! grep -q '^TZ=' <<<"$server_env" || fail "a blank TZ reached the server"
  echo "-- a blank AUTH_SECRET gets a private one that survives a restart"
}

echo "== fresh install: $IMAGE"
AUTH_SECRET_VALUE="" start smoke-fresh "$IMAGE" "$WORK/fresh"
# Logs are captured first: under pipefail, `docker logs | grep -q` fails
# whenever grep exits early and docker logs gets SIGPIPE.
LOGS="$(docker logs smoke-fresh 2>&1)"
grep -q "All migrations have been successfully applied" <<<"$LOGS" \
  || { docker logs smoke-fresh >&2; fail "migrations did not apply on an empty volume"; }
echo "-- migrations applied to an empty database"
check_running_image smoke-fresh
check_generated_secret smoke-fresh
stop smoke-fresh

if [ -n "$PREVIOUS" ]; then
  echo "== upgrade: database created by $PREVIOUS, then $IMAGE"
  start smoke-prev "$PREVIOUS" "$WORK/upgrade"
  stop smoke-prev
  start smoke-upgrade "$IMAGE" "$WORK/upgrade"
  LOGS="$(docker logs smoke-upgrade 2>&1)"
  grep -qE "No pending migrations|successfully applied" <<<"$LOGS" \
    || { docker logs smoke-upgrade >&2; fail "migrate deploy did not complete against the existing database"; }
  check_running_image smoke-upgrade
  stop smoke-upgrade
fi

echo "== docker smoke test passed"
