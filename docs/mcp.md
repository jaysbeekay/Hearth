# MCP server

[Back to the README](../README.md)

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
[Importing records over MCP](#importing-records-over-mcp)). Contracts and products are always exposed; the rest mirror
whichever optional modules (Travel, Vehicles, Home, Inventory, Wealth) this
household has enabled, same as the in-app AI Assistant — disable a module and
its tool disappears on the next connection. Once the household has moved to
items, the item tools stay whether or not Inventory is enabled.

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
