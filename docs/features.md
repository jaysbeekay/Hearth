# Features

[Back to the README](../README.md)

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

**Inventory** *(opt-in module)*
- Catalogue household items, appliances and valuables with receipts and serial numbers

**Passkeys**
- Register Face ID, Touch ID, or a security key as an alternative to your password from **My account → Passkeys**
- Passkeys are per-user and opt-in — passwords continue to work normally
- Adding a passkey asks for your current password; resetting a forgotten password removes your passkeys, so add them again afterwards
- Signing in with a passkey appears as a second button on the login page
- Requires `APP_URL` to be set to the correct hostname (used as the WebAuthn Relying Party ID)

**Platform**
- Optional bring-your-own-key AI extraction (Claude, Gemini, OpenAI or OpenRouter), set up by an admin for the household, for higher accuracy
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
- Phone app for iPhone and Android, connected to your server, or on its own on iPhone (not available on Android yet): see [Phone app](mobile-app.md)
