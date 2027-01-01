# Document scanning and AI

[Back to the README](../README.md)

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
   text. If they miss something important (see "When a document is sent" under
   [Bring your own AI key](#bring-your-own-ai-key)) and `OLLAMA_BASE_URL`/`OLLAMA_MODEL` are set, the text is sent to
   your Ollama server with a prompt asking it to return the same fields as
   JSON. Its answers fill the gaps and replace the rules' guesses, but not a
   value the rules read next to a clear label.

The Ollama fallback is optional and off by default (heuristics-only). If
your app container can't resolve `localhost` to your host machine's Ollama
instance, point `OLLAMA_BASE_URL` at the host's LAN IP or
`http://host.docker.internal:11434` instead. No document text or extracted
fields are ever sent anywhere else — only to the Ollama server you configure,
or to a cloud AI provider you've explicitly opted into, [below](#bring-your-own-ai-key).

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
Anthropic Claude, Google Gemini, OpenAI, or OpenRouter — from **Household settings → AI &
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

This requires the server to have `ENCRYPTION_KEY` set (see [Configuration](configuration.md#configuration)); the household's
key is encrypted at rest (AES-256-GCM) and is never displayed back after
saving. Without it, a cloud provider's key can't be saved, so extraction stays
fully local/self-hosted. Word docs (`.doc`/`.docx`) aren't supported by this
path either, for the same reason local OCR skips them.

## Routing AI traffic through an agent firewall (optional)

Document extraction and the household chat assistant both send content to an
AI provider — your configured cloud provider, or a local Ollama server — and
read its response back. A document or a tool result is untrusted input by
the time it reaches the model (the extraction prompts and the assistant's
system prompt are already hardened against it, see [Security notes](self-hosting.md#security-notes)),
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
[`docs/security/prompt-injection.md`](security/prompt-injection.md).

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
