<p align="center">
  <img src="https://raw.githubusercontent.com/jaysbeekay/Hearth/main/public/icon.svg" alt="Hearth logo" width="88">
</p>
<h1 align="center">Hearth</h1>
<p align="center">Your household's contracts, warranties and renewals in one place, on a server you control.</p>

![The Hearth dashboard, listing what is due](docs/screenshots/dashboard.png)

Hearth keeps track of what your household signs up for and owns, and reminds
you before something expires, renews or needs a service.

## Try the demo

**<https://hearth.cjak.com.au>**

| Email | Password |
| --- | --- |
| `demo@example.com` | `hearth-demo` |

It's a made-up household, so change any record you like: the demo resets every
day. Everyone shares this login, so keep real details and documents out, and
leave its password and sign-in settings alone.

## What it does

- **Contracts and warranties.** Dates, costs, providers and serial numbers,
  with the paperwork attached. The dashboard leads with what needs attention.
- **Reminders.** By email, browser notification, [ntfy](https://ntfy.sh) or
  webhook, as many days ahead as you choose.
- **Document scanning.** Upload a PDF or photo and Hearth fills in the details
  for you to check. Scanning runs on your own server (or on the phone, without
  one); you can connect your own AI provider for harder documents.
- **Spending.** What your contracts cost each month, and a regular prompt to
  ask whether you still need them.
- **One shared household.** Everyone you invite sees the same records. There
  is no public sign-up.

Switch on more when you want it: **Properties**, **Vehicles**, **Travel**,
**Inventory** and **Wealth**. See the [full feature list](docs/features.md).

| Contracts | Upload a document |
| --- | --- |
| ![Contracts list](docs/screenshots/contracts-list.png) | ![Checking the details Hearth read from a document](docs/screenshots/import.png) |

| Contract detail | Upcoming |
| --- | --- |
| ![Contract detail](docs/screenshots/contract-detail.png) | ![Upcoming dates](docs/screenshots/upcoming.png) |

Sample data shown. [More screenshots](docs/screenshots/README.md)

## Get started

You need Docker with Compose. In a new folder:

```bash
curl -fsSLO https://raw.githubusercontent.com/jaysbeekay/Hearth/main/docker-compose.yml
echo "AUTH_SECRET=$(openssl rand -base64 32)" > .env
docker compose up -d
```

Open <http://localhost:3000> and create the first admin account. If other
people can reach the server before you do that, set
[`SETUP_TOKEN`](docs/self-hosting.md#security-notes) first.

Your database and documents are in `./data`. To back up, run
`docker compose stop`, then copy `./data` and `.env` (or set up
[automatic backups](docs/self-hosting.md#database-backups)). To update, read the [changelog](CHANGELOG.md), then run `docker compose pull` and
`docker compose up -d`.

Everything else is optional. Invitations, passkeys and the links in reminders
need `APP_URL`, the address you open Hearth on. The other settings are in
[Configuration](docs/configuration.md).

You can also [deploy to Render](docs/self-hosting.md#deploy-to-render) or
[another Docker host](docs/self-hosting.md#other-docker-hosts).

## Phone app

Hearth works in a phone browser and can be added to the home screen. There are
also iPhone and Android apps, which work in two ways:

- **Connected** to your own Hearth server, free.
- **On this device**, with no server: records are kept in an encrypted
  database on the phone, for a one-time purchase.

The apps aren't in the App Store or Google Play yet. The Android APK is
attached to each [release](https://github.com/jaysbeekay/Hearth/releases/latest);
for now it works only connected to your server, because the on-device purchase
isn't available on Android yet. See [Phone app](docs/mobile-app.md).

## Documentation

| Guide | Covers |
| --- | --- |
| [Self-hosting](docs/self-hosting.md) | Docker, Render, HTTPS and client certificates, backups and restore, security |
| [Configuration](docs/configuration.md) | Every main setting, reminders, webhooks, barcode lookup |
| [Document scanning and AI](docs/document-scanning-and-ai.md) | What is read, where it is sent, your own AI key, AI firewall |
| [MCP server](docs/mcp.md) | Asking an AI agent about your household data |
| [Phone app](docs/mobile-app.md) | On-device mode, app lock, sharing files, true push, Siri |
| [Development](docs/development.md) | Running from source, tech stack, releasing |
| [Privacy](PRIVACY.md) | What data Hearth handles and where it goes |

## Locked out of your own Hearth?

If nobody can sign in as an admin and email isn't set up, make a password
reset link on the server, from the folder that holds `docker-compose.yml`:

```bash
docker compose exec app node scripts/reset-password.mjs                  # lists the admin accounts
docker compose exec app node scripts/reset-password.mjs you@example.com  # prints a reset link
```

The link works once, for 30 minutes. See
[the details](docs/self-hosting.md#locked-out-of-your-own-hearth), including
what to do without Compose or if you've lost your two-factor codes.

## License

[GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only). You're free
to run, study, modify and share Hearth. If you modify it and let other people
use it over a network, you must make your modified source available to them
under the same licence.
