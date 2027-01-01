# Privacy Policy

Last updated: 30 December 2026

Hearth is a household records app. This policy covers the web app and the
Android and iOS apps. Your records are kept in one of two places:

- **Connected mode**, and the web app: on a Hearth server that you, or someone
  in your household, runs.
- **Standalone mode**, in the phone app only: on your phone.

There is no Hearth cloud. The developer never receives your records, documents
or passwords. If you buy standalone mode, the developer can see the purchase,
as described under [Purchases](#purchases). If you turn on push reminders in
the phone app, they pass through a relay that can't read them, as described
under [Push to the phone app](#push-to-the-phone-app).

This policy applies to the software as distributed. If your household's
administrator has changed it, ask them directly.

## Who makes Hearth, and how to ask a question

Hearth is developed by CJAK Consulting. Its source code is public, at
[jaysbeekay/Hearth](https://github.com/jaysbeekay/Hearth).

For privacy questions, write to: privacy [at] cjak.com.au

Replace [at] with the at sign. It is written this way to keep it off spam
lists. If someone else runs the server you use, ask them about the
records on it: the developer can't see or delete them.

## Standalone mode: data on your phone

**Records** are kept in a database on the phone, encrypted with a random key
that Hearth makes the first time and keeps in the phone's secure storage.

**Documents and photos** are kept in the app's private storage. Hearth doesn't
add its own encryption to them; they rely on the phone's.

**Backups** are made only when you ask. The file holds all your records and
documents, encrypted with a password you choose. You pick where it goes, such
as Files, iCloud Drive or Google Drive. Hearth doesn't receive the file or the
password. Versions before encrypted backups saved unencrypted files; Settings
offers to delete the ones it can still see.

**The phone's own backups** are separate. On an iPhone, Hearth marks
its records and documents to be left out of iCloud and computer backups; small
settings, such as which modules are shown, can still be in them. On Android,
Hearth is left out of them.

**Reminders** are scheduled on the phone, and only if you turn them on. A
reminder shows the record's name and date, which others may see on your lock
screen.

**App lock**, if you turn it on, asks for your face, fingerprint or the phone's
passcode. The phone does that check, and Hearth only learns whether it passed.

**Siri**, on an iPhone, can answer "What's due in Hearth". For this Hearth keeps
the names and dates of what's due in a separate file on the phone, outside the
encrypted database. The iPhone encrypts the file while it is locked, and it is
left out of backups. It is cleared when you leave standalone mode or restore a
backup. While app lock is on it holds no names or dates, and Siri only says that
Hearth is locked. What Siri does with your question and the answer is covered by Apple's
privacy policy.

**Camera and photos** are used only when you scan or attach something. Pages
are read on the phone and never sent to the developer. On an iPhone this uses
Apple's own scanner and text recognition. On Android it uses Google's ML Kit,
and Google Play services provides the scanner. ML Kit doesn't send Google your
pages, but Google says it does collect
[usage and diagnostic data](https://developers.google.com/ml-kit/android-data-disclosure):
the phone's model and Android version, the app's version, device and
installation identifiers, speed, file sizes and error codes.

## Purchases

Connected mode is free and involves no purchase service.

Standalone mode is a one-time purchase. The App Store or Google Play takes the
payment under its own privacy policy. Hearth never sees your card or bank
details.

Hearth uses [RevenueCat](https://www.revenuecat.com/privacy) to show the price
and check whether you've paid. The app contacts it when you choose **Use on
this device**, even if you don't buy, and when standalone mode opens. According
to RevenueCat, it can receive:

- a random ID for the app on your phone. Hearth doesn't give it your name,
  email address or an account
- your purchase history, with the store's receipt or purchase token
- the device type and operating system, your language and region, and when the
  app was last used
- your IP address, and the country it suggests

It never receives your records or documents. The developer uses this to unlock
the app, restore purchases and see sales. Hearth doesn't use it for
advertising.

## Connected mode: data on your server

Everything you enter is kept in your server's own database and file storage:
contracts, warranties, trips, vehicles, properties, inventory items,
portfolios, notes, documents and photos. Passwords are stored only as hashes.
If the server has an `ENCRYPTION_KEY`, Hearth also encrypts saved secrets such
as API keys. It doesn't encrypt the rest of the database or the documents, so
protect the server's disk.

Everyone in the household can see its records. Assistant chats are private to
the person who started them. A member can also make a temporary link to a
document. Anyone with the link can open that document for 24
hours, or until it is turned off.

The server also keeps a Security log of failed sign-ins, password and role
changes and similar events, which can include email and IP addresses.

**The phone app** saves your server's address on the phone and opens that
server. An imported client certificate is kept in the app's private storage on
Android, protected by the phone's keystore, or in the iOS Keychain. It is used
only to connect to your server. If you turn on phone reminders, they are
scheduled on the phone and show the record's name and date. In an app built
for push, your server sends them instead: see
[Push to the phone app](#push-to-the-phone-app).

**Your browser**, and the phone app, keep copies of pages you've opened, and
changes made while offline until they reach the server.

## What your server sends elsewhere

Most of these are off until someone in your household sets them up. Address
lookup, maps and price feeds work without setup when you use that part of
Hearth.

| Feature | What's sent | Where |
| --- | --- | --- |
| Email | Reminders, invitations and password resets. Reminders name the record, its dates, and the provider, manufacturer or tenant | Your email (SMTP) server |
| Email a document to Hearth | Nothing beyond signing in. Hearth reads messages and saves their attachments | Your mailbox (IMAP) |
| Push to a browser | The record's name and dates, encrypted | Your browser's push service |
| Push to the phone app | The record's name and dates, encrypted so that only the phone can read them, and the phone's push token | The app's push relay, then Apple or Google |
| Push by ntfy | The record's name and dates | Your chosen [ntfy](https://ntfy.sh) server |
| Webhooks | The record's name, provider or manufacturer, and dates | Addresses you set |
| Document auto-fill with Ollama | The document's text, or the photo | Your Ollama server |
| Document auto-fill with your own AI key | The whole document or photo, when Hearth's own rules miss an important detail (Household settings lists which) | The provider you choose: Anthropic, Google, OpenAI or OpenRouter |
| Assistant | Your messages, and the household records needed to answer them | The provider you choose, or your Ollama server |
| Barcode lookup | The barcode's number | [UPCitemdb](https://www.upcitemdb.com) |
| Property address lookup | The address you type | [OpenStreetMap Nominatim](https://nominatim.org) |
| Property map | The area shown, sent by your browser with its IP address | OpenStreetMap, or the map provider you set |
| Wealth prices and exchange rates | Share, crypto and currency codes, not how much you hold | Yahoo Finance and CoinGecko |
| Flight status and distance | Flight numbers and airport codes | AviationStack |
| GitHub sign-in | What's needed to sign you in | GitHub |
| Off-site backups | The whole database, encrypted first. Document files aren't included | Your S3-compatible storage or SFTP server |

Each of these services has its own privacy policy. AI providers are used with
your own key, under your own account with them.

### Push to the phone app

This applies only to an app built for push, and only once you turn on "Notify
this phone" there. Other builds schedule reminders on the phone and send
nothing.

The phone makes a pair of keys and keeps the private one. Your server encrypts
each reminder to the phone's public key and sends it to the app's push relay,
which hands it to Apple's or Google's push service for delivery. The relay is
run by whoever built the app: for the app from the App Store or Google Play,
the developer.

- **The relay** sees the phone's push token, your server's IP address, the
  time, and the encrypted reminder. It can't read the reminder. It writes none
  of this to disk or to its logs. To limit abuse it counts sends per token and
  per sending address, in memory, for up to an hour.
- **Apple or Google** see the push token, the time and the encrypted
  reminder, under their own privacy policies.
- **Your server** keeps the phone's push address, which contains the token,
  and its public key, until you turn push off, sign out or remove the phone
  from your devices.

On an iPhone, a reminder that arrives while Hearth is closed shows only
"Hearth reminder" until you open it. Turning push off deletes the keys from
the phone.

Barcodes are read from the camera on your own device. Only the number is
looked up, and only if barcode lookup is on.

If the server has an `AI_EGRESS_PROXY_URL`, AI requests go through that proxy
first. If the proxy intercepts TLS it sees the whole request, including your
API key and documents. If not, it sees only the provider's hostname. It always
sees requests to an Ollama server on plain http in full.

## AI tools you connect

An administrator can let an outside AI tool read household records through
Hearth's MCP server. It is off unless an access token is set. The tool gets
whatever its questions return, which can include contract numbers, contact
details, notes, tenants' names and net worth. It never gets documents or
passwords.

A token can also be allowed to **propose** new contracts, warranties or
inventory items. A proposal waits under Documents → Imports, and nothing is
added until someone in the household approves it.

What the tool does with what it reads is up to that tool and its provider.

## How long data is kept, and how to delete it

**In standalone mode:**

- Deleted documents are kept for 30 days so you can restore them, then their
  files are deleted. You can delete them sooner.
- Deleted records disappear from the app but stay in its encrypted database,
  and in new backups.
- To delete everything, delete the app. Delete any backup files you saved
  separately. On an iPhone, the encryption key can stay in the Keychain; it
  holds no records. Switching to connected mode doesn't delete anything.

**On your server:**

- Most deleted records and documents go to Trash for 30 days, then they and
  their files are deleted. You can delete them sooner from Trash. Portfolios,
  holdings and Assistant chats are deleted straight away.
- You can delete your own account at any time under **My account → Delete my
  account**, after confirming your password. If you sign in with GitHub and
  never set a password, set one with Forgot password first. An administrator
  can also remove a member, under Household settings → Members.
- Either way, this deletes the member's sign-in details, passkeys, two-factor
  authentication, notifications, calendar feed, preferences and Assistant
  chats. The household's records and documents stay, and the ones they added
  say "Added by a former member". The only administrator has to make someone
  else an administrator first.
- The Security log keeps a deleted member's email address for 90 days, then
  replaces it with "Deleted member". An attempt to sign in with that address
  later is logged like one with any unknown address. The log's other entries
  have no time limit.
- What an AI provider read from a document in the Inbox is saved in your
  database until the document is filed or discarded, so the document isn't
  sent again each time you open the Inbox.
- Off-site and local backups are kept up to the number the administrator sets,
  7 by default. They can still contain something you've deleted, including an
  account or its email address.
- To delete everything, the person who runs the server deletes its data folder
  and backups.

**Purchases:** Apple, Google and RevenueCat keep purchase records under their
own policies. To ask for the RevenueCat record to be deleted, write to the
address above. It isn't linked to your name, so include the purchase date and
which store you used to help find it.

## What Hearth doesn't do

Hearth shows no ads, sells no data and doesn't track you across other apps or
websites. It has no analytics or crash reporting of its own. The only usage
data that parts of the app send are what RevenueCat and ML Kit collect, as
described above.

## If you run a server for others

You are responsible for the information of the people who use it. This policy
describes what the software does, not your legal obligations. See the
[Security notes](docs/self-hosting.md#security-notes) for the protections Hearth has.

## Changes to this policy

Changes to what Hearth keeps or sends are recorded in this file and in
[`CHANGELOG.md`](CHANGELOG.md).
