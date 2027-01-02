# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
Versions follow [Semantic Versioning](https://semver.org/), starting at `0.1.0`.

## [Unreleased]

### Added

- **The phone app connects to a home network IP address over http** (#799),
  such as `http://192.168.1.20:3000`. It first warns that the traffic isn't
  encrypted, so others on the same network could read it, and asks again each
  time the app starts: the same address can be someone else's device on
  another network. This covers 10.x.x.x, 172.16.x.x to 172.31.x.x,
  192.168.x.x and IPv6 fc00::/7. Public addresses still need https. A link or
  redirect can't send the app to another http home address you weren't warned
  about. Use https where you can, and only connect to a server you trust.
- **A release can upload itself to Google Play.** With the
  `PLAY_SERVICE_ACCOUNT_JSON` secret set, the Android build for a release tag
  sends the signed bundle to Google Play's internal testing track. Moving it
  on to testers or production stays a step in the Play Console. Without the
  secret nothing changes (see "Releasing" in the README).
- **A demo you can host yourself.** `docker/demo/docker-compose.yml` and
  `docker/demo/refresh.sh` run the sample household on your own server and
  replace it each night with an image GitHub builds from the latest release, so its dates stay current
  and visitors' changes are cleared (see `docs/deployment/demo.md`). With
  `DEMO_DOMAIN` set it is served over HTTPS with a Let's Encrypt certificate. The
  sample household now ends with the move to Items, so the demo shows Items.
- **One command sets up a demo server.** `docker/demo/setup-ubuntu.sh` takes a
  new Ubuntu server to a running demo with HTTPS, a firewall, automatic
  security updates and the nightly reset. With `--claude` it also installs
  Claude Code, so the server can be looked after from the Claude app (see
  `docs/deployment/demo-server.md`).
- **Send a file to Hearth from another app (#1112; mobile shell, both
  modes).** Hearth is now offered when a file is shared on Android, or shared
  or opened on iPhone, for example a warranty that arrived as an email
  attachment. The file is added to Documents → Inbox with the same checks as
  a picked file (15MB, contents must be a supported type), and one that is
  refused isn't kept; one that couldn't be saved is kept, outside the cache
  and outside phone backups, and tried again. Android lists Hearth for sharing PDFs, photos and Word
  documents and for opening PDFs and Word documents; it reads only an address
  the sending app granted, never a file path or one of Hearth's own files.
  With app lock on, the file is added after unlocking. One file at a time.
  In connected mode the file is uploaded to the server's Documents → Inbox
  once a member is signed in, and kept on the phone for another try if the
  upload doesn't get through, with a Discard button; update the server before
  the app, since an older server leaves the file waiting on the phone.
  Switching the app to another server drops a waiting file.
- **Restore a backup on a new phone, and say where standalone data lives
  (#491, #492; mobile shell).** Once the standalone unlock is confirmed, by
  buying it or with Restore purchases, a phone with no records offers
  "Restore from a backup" on its dashboard, next to "Start fresh". It
  runs the same Replace restore as Settings; if the file picker is closed or
  the restore fails, the phone stays empty and the offer stays. Before
  replacing, it checks again, inside the restore's write lock, that the
  phone still has no records, so one added while the backup is being
  checked is never wiped. "Start fresh" is saved in the encrypted database,
  not iOS preferences, so a new iPhone set up from an iCloud backup still
  gets the offer. On iOS, the standalone document folders are now left out
  of iCloud and computer backups (a small `BackupExclusion` plugin; the
  database was already excluded). The "Use on this
  device" choice and the paywall now say that standalone data is kept only on
  this phone and that backups are up to the user, and Help repeats it, links
  to Back up this phone and lists the new-phone steps (also in the README's
  mobile section). App Store and Google Play listing drafts are in
  `docs/mobile/store-listing.md`, and the accepted backup proposal is in
  `docs/proposals/standalone-backup-226.md`. The Android manifest now says
  why `android:allowBackup` stays `false`. Changes are in
  `ios-shell/www/app.js`, `index.html`, `style.css` and
  `ios/App/App/BackupExclusionPlugin.swift`.
- **Archive an item you no longer have** (#355). Once your household has
  moved to items, an item's page has Archive, as a vehicle or property does.
  An archived item leaves the list, its counts, reminders and Needs
  attention, and waits under "Archived" at the foot of the list, where
  Restore brings it back. Search still finds it, marked as archived.
- **Move to items** (#380). An admin can now move the household's warranties
  and inventory into one list of items, under Household settings → Move to
  items. A warranty and the inventory record linked to it become a single
  item, with their documents, reminders and history. The move asks you to
  confirm a backup first, because nothing inside Hearth undoes it; it holds
  changes to those records while it runs, and if anything doesn't add up
  (a lost document file, a record in Trash on one side only) it stops,
  changes nothing and lists why. Until an admin runs it, nothing changes.

### Changed

- **A shorter README.** It now has Hearth's logo, what the app does, how to
  install it, the phone app and account recovery. The reference sections
  moved to guides under `docs/`: self-hosting, configuration,
  document scanning and AI, MCP, phone app and development. The full
  screenshot set is in `docs/screenshots/README.md`, with the main pages
  recaptured. Docker Hub's overview now follows the README's links and images.

- **iPhone builds use Xcode 27 and the iOS 27 SDK** (mobile shell). Apple
  accepts only builds made with the iOS 27 SDK from April 2027, and warned
  about it (ITMS-90725) on each upload made with Xcode 26. The TestFlight
  workflow and the pull request iOS check now run on GitHub's `xcode-27`
  image. From April 2027 this also means the App Store listing needs iPhone
  Duo screenshots; see `docs/deployment/app-store.md`.

- **Add is on every page (#204).** One Add sheet opens from the sidebar on a
  desktop and from the top bar on a phone, as well as from the dashboard, and
  leaves the page behind it where it was. It starts with what you have: take
  a photo (phones; it waits in the Inbox), upload a document, or scan a
  barcode, which opens the item or warranty form with the scanner ready.
  Below that is a blank form for every record type the household has switched
  on, now including properties, vehicles, trips and portfolios. A repair, a
  vehicle service record and a trip booking ask which property, vehicle or
  trip they belong to, go straight to the form when there is only one, and
  say what to add first when there is none, so no choice ends on a list. Add
  is not shown on a create, edit or renew screen, on Upload, or to read-only
  members.
- **Warranty is no longer a contract category (#458).** A warranty belongs on
  an item, so the category is gone from the contract form, Upload, the Inbox,
  the Assistant, MCP import proposals and the phone app, and a scan that reads
  as a warranty no longer suggests it. A contract already in the category
  keeps it and stays editable. Once your household has moved to items, each
  one shows a notice with two answers, and the dashboard's Needs attention
  lists how many are waiting. **Move to items** makes an item with a warranty
  from it, with its dates, cost, notes, reminder settings, a running snooze
  and a copy of every document; writes what an item has no field for (the
  contract number, contact, renewal, notice period, tax and vehicle) into the
  item's notes; and puts the contract in Recently deleted. Nothing is cut to
  fit: if the notes would be too long, the move says by how much. **Keep as
  a contract** files it under Other. A cancelled contract, and cover that is
  billed regularly, can only be kept, and scanned details still waiting to
  be checked are checked first. Nothing is moved without a tap.
- **SFTP backups use `ssh2-sftp-client` 13.** It needs Node 22.12 or later
  (the Docker image ships Node 26). The release also fixes a path traversal in
  `downloadDir()`, which Hearth never calls. Three type packages that only
  duplicated types their libraries now ship were removed, and Dependabot no
  longer proposes Prisma 8: it drops `prisma generate` and the generated
  client, and its SQLite support is still Early Access.
- **Email is sent with `nodemailer` 11.** It reads addresses more strictly: a
  From or recipient that isn't one plain address (text after the address, two
  addresses in one entry, a space inside the domain) is now refused with an
  error instead of being repaired, and nothing is sent. `Name <you@example.com>`
  and `you@example.com` work as before. The `package.json` override that held
  every copy at version 10 now follows Hearth's own version, so Dependabot can
  propose updates again.
- **Phone app: one way of setting reminders in both modes** (#1205). The two
  modes each had their own, so a fix could reach one and not the other.
  - **On Android, standalone users need to set their notification choice
    again.** The phone's settings listed "Hearth reminders" once for each mode.
    The standalone one goes the first time you open the app after updating, and
    its reminders move to the other. If you had changed its sound or turned it
    off, do so again on the one that's left.
  - In standalone mode, Hearth now says so if the phone doesn't answer, and no
    longer waits for ever. A slow phone gets more time when there are many
    reminders to set. Reminders already set stay if an update fails. If
    Turn off can't remove them, they stay on and you can try again. If the app
    is closed while it turns them off, the rest go the next time you open it.
  - In both modes, if Android can't make Hearth's entry in its settings, the
    reminders are reported as failed. They were counted as set before, though
    nothing would show.

### Fixed

- **Phone app, standalone: a scan reads what a server would** (#1204). A lease
  now fills its start and end dates, and its rent counts as weekly unless the
  document states another billing frequency. A scanned contract gets a category when its provider or title
  suggests one, unless you have picked one. A warranty length such as
  "24 months" fills "Warranty length (months)", which offers the end date, and a
  warranty end date printed as "14 11 2028" is read. An email address that is
  too long to be one is left out, and so is a number on a very long line.
- **Phone app, standalone: Spending lists categories as the web does**
  (#1204). Each category shows its name, such as "Car insurance", instead of
  `CAR_INSURANCE`, and one that costs nothing a month is left out.
- **Phone app, standalone: Still needed is refused for a contract that has no
  cost review** (#1204), such as one cancelled since the screen was drawn.
- **Phone app, standalone: a deleted record's reminders no longer stay on the
  phone** if the app was closed, or the phone didn't answer, before they could
  be removed. They go the next time you open the app.
- **Phone app, standalone: restoring a backup that has reminders off clears
  the ones on the phone.** They kept arriving for the records it replaced,
  while the app said reminders were off.
- **Android app, standalone: reminders arrive while the phone is idle**
  (#1193). Android could hold a 9:00 reminder back until the phone was next
  used. Reminders are now allowed through, as they already were when connected
  to a server. They can still be some minutes late, and the app still doesn't
  ask for the exact alarm permission. Reminders already set change the first
  time you open the app after updating.
- **"Save for later review" is kept when you save offline** (#1114). A contract,
  warranty or item filled in from a scan and saved without a connection lost
  its review once it synced: it never appeared on Quick check, and its scanned
  values stood unchecked. It now waits for review as it does online, and a scan
  you confirm offline is written to the Security log.
- **Phone app: reminders stop for the mode you aren't using** (#1187). After
  you moved between standalone mode and a server, reminders from both kept
  arriving, and tapping one from the other mode didn't open its record. Opening
  a server now stops the phone's own reminders, and using Hearth on this device
  stops the server's. They're set again when you switch back, without turning
  them on again. Connecting to a different server stops the last one's too. The
  first screen says so.
- **Phone app: you can leave a server you connected to** (#1148). Once the app
  had opened a server, nothing led back to the server address or to standalone
  mode, short of clearing the app's data. The sign-in page, More, and the
  account menu on a tablet now have "Change server or mode". The app asks you to
  confirm first and keeps the address. It needs the updated app and server.
- **The iPhone app opens `.home.arpa` servers over http** (#799). It accepted
  such an address, but iOS then blocked the connection.
- **Docker Compose passes on every documented setting, and starts with the
  defaults** (#1139). `TZ`, `SQLITE_JOURNAL_MODE`,
  `BLOCK_PRIVATE_NETWORK_TARGETS`, GitHub sign-in and the `EMAIL_INGEST_*`
  settings were missing from both Compose files, so setting them in `.env`
  did nothing. Update your copy of the Compose file to use them, and check
  `.env` for values that were ignored until now. `AUTH_SECRET` can now stay
  blank with Docker: the container makes one on first start and keeps it in
  `./data/auth-secret`.

- **Phone app, standalone: a refused reminder top-up no longer clears the
  phone's reminders** (#1101). When the app came back and tried to add the
  Reminders that hadn't fitted, it first cancelled every one already
  scheduled. If the phone then refused, none were left until the app was
  restarted or something was saved. A top-up now leaves what is scheduled
  where it is and only adds the rest.
- **Scans no longer read a tax rate or a phone number as the cost (#1090;
  web and mobile shell).** "Total 45.00 EUR 8.1% VAT" filled the cost with
  8.1, and a phone number grouped with non-breaking spaces before a currency
  code was read as an amount. A percentage is now never taken for an amount or
  for the number a currency code belongs to. A line that only states a rate
  ("Annual payment discount: 10%") no longer decides the billing frequency
  either, so a monthly cost isn't pre-selected as Annually.
- **Phone app: the standalone unlock can be bought** (#399). The iPhone and
  Android apps shipped placeholder RevenueCat keys, so the unlock screen said
  it couldn't load the price and Buy stayed disabled. Both now have their real
  public key. On Android the price appears once the `standalone_unlock`
  product is active in Google Play.
- **Inbox: adding a document to an existing record waits for its parent to be
  chosen (#1092).** With more than one Vehicle, Property, Trip or Holding, the
  record list was filled with the first one's records while the parent list
  still said "Choose…", so a document could be filed under a parent nobody
  picked. The record list now stays disabled until a parent is chosen.
- **Phone app, standalone: reminders past the phone's limit are no longer
  lost** (#1080). An iPhone keeps only the soonest 64 notifications an app
  has waiting and drops the rest without saying, and the app scheduled every
  future reminder at once. With the usual four reminders per date, about 16
  dated records was enough to lose the later ones. On an iPhone it now
  schedules the soonest 60 and adds the rest as the earlier ones pass, each
  time the app is opened; a phone already over the limit is put right the
  first time the updated app is opened. Android holds far more, so there the
  limit is 400.
- **Cost review: two Undos in a row no longer erase an earlier review
  (#1095).** When two members answered "Still needed" on the same Contract
  on the same day and the second pressed Undo, the first member's Undo then
  cleared the Contract's Cost review altogether, losing the review from
  before both answers. The first member's answer now stays and can't be
  undone once another member's Undo has brought it back.
- **Phone app, standalone: tapping a reminder opens its record** (#1080), as
  it already did when connected to a server. A lease's reminder opens its
  property. With App lock on it opens after the check, and a half-filled
  form is left alone.
- **Phone reminders: an unanswered permission check no longer blocks the ones
  after it (#1096; connected mode).** While updating the phone's reminders,
  Hearth asked the app for the notification permission a second time with no
  time limit. If the app dropped that call, every later update and cancel on
  that page waited forever, so signing out or turning Phone reminders off
  could leave reminders on the phone. The check now gives up after five
  seconds like the first one, and the update reports that the app didn't
  respond.
  The same limit now covers everything else asked of the app during an update
  or a cancel (listing, cancelling and scheduling reminders), so no dropped
  call can hold up the ones after it. If a schedule that ran out of time
  still lands after a sign-out or Turn off, it is cancelled again, and if a
  late call lands after a newer update, the phone's reminders are updated
  once more.
- **Phone app: the unlock screen only ever sells the unlock** (#399). If the
  store's current offering didn't contain the standalone unlock, the app
  offered whatever product came first under the unlock's name. It now says
  the purchase isn't available.

### Security

- **Docker image: musl from Alpine edge (#1104).** CVE-2026-107891 (HIGH) is
  fixed in musl 1.2.6-r6, which Alpine v3.24 still doesn't have, so the image
  now takes `musl` and `musl-utils` from edge (1.2.6-r9 today). The build
  stops if edge moves to a newer upstream musl than 1.2.6. The Docker Scout
  exception for this CVE is removed.

## [0.23.0] - 2026-12-29

### Added

- **Cost reviews** (#243). A contract that renews automatically, has a cost
  and has no notice deadline now comes up in Needs attention every six
  months, with what it costs a year, so a subscription nobody uses gets
  looked at. **Still needed** sets the next review, with an Undo on the
  toast in case of a slip; **Mark as cancelled** ends them. The contract's page shows who last reviewed it and when. A
  review is on Upcoming and in the calendar feed, can be snoozed, and sends
  reminders like any other date. They are on from this release: contracts
  already in Hearth get their first review six months after you update, so
  nothing is overdue straight away. An admin can change how often, or switch
  them off, under Household settings → Reminders → Cost reviews. Webhooks
  get a new event for them, `contract.cost_review`, with the review's day as
  `costReviewOn` (see README). The MCP and Assistant tools list a review in
  `whats_due` and in a contract's `due` entries, and contracts carry
  `lastCostReviewAt`. The phone app's own (standalone) mode has them too:
  the same rule, **Still needed** with an Undo on the toast (the contract
  shows when it was last reviewed, and by whom once the phone's profile has
  a name), **Mark as cancelled**, phone reminders, and the interval under Reminders → Cost
  reviews, which is kept in backups. There, the first review of a contract
  already on the phone is six months after the app is updated.

- **Add an Inbox document to an existing record** (#581). The Inbox's type
  list now also offers Service record, Maintenance record, Rental statement,
  Trip segment and Trade, for the modules that are switched on. Pick the
  vehicle, property, trip or holding, then the record, and the document is
  added to it. Text the Inbox already read goes with the file, so Search
  finds it by its contents straight away. The record has to exist already:
  the Inbox doesn't create one.

- **Billing frequency in the review panel and Quick check** (#958). A billing
  frequency read by a scan is now listed with the other scanned fields when a
  contract is saved for later review, so a wrong one can be changed there
  before confirming. One you chose yourself isn't listed.

- **View document on the Upload and Inbox review cards** (#942). A View
  document button opens the preview over the form, so scanned values can be
  checked against the file without leaving the page or losing what was
  typed. Both offer it for photos and PDFs. In Safari and on an
  iPhone, a PDF picked on Upload opens in a new tab, since those browsers
  can't show one inside the page before it is saved. Word files have no
  preview, as before.

- **"Next is …" when nothing is due (#943).** An empty Due list on the dashboard now names the next dated entry and links to it ("Next is Car insurance on 1 Mar 2027."), as Upcoming does. The phone app's own dashboard names it too. A Snoozed record and a Trip are never named. For a vehicle or a rented property, the phone app says which date it is too ("Next is Corolla · Registration expires on 15 Feb 2027.").

- **Warranty length (months)** (#941). When a warranty has no end date yet,
  type the length printed on the receipt ("24") beside Warranty end date, on
  the Add and Edit warranty form and on both upload review cards. With a
  purchase date, Hearth offers the end date it gives, and fills it in only
  when you take it; without one, it says a purchase date is needed. The length
  is only a calculator and isn't saved. A scanned length still fills it in.
  The phone app's on-device mode has the same field on its warranty form.

- **Phone app: says when a contract's cost isn't counted** (#957). On the
  standalone Contract form, a cost with no billing frequency gets the web's
  note under Billing, and the contract's screen says the cost isn't counted
  in the monthly total or Spending, with an Add billing frequency button.

- **Snooze in the phone app without a server** (#914), as on the web. A
  contract, warranty or vehicle in Needs attention can be snoozed for 1 week,
  30 days or until a date you choose. Its reminders before that day are
  dropped, and renewing it or changing its dates ends the snooze. Backups keep
  snoozes.
- **Phone app: optional app lock in standalone mode** (#841). Turn it on in
  Settings to have Hearth ask for your face, fingerprint or phone's passcode
  when it opens, and again after a minute in the background. While it is on,
  the app switcher shows a plain cover instead of your records. It is off by
  default, and turning it on or off needs the same check. It needs a passcode
  on the phone. While it is on, Siri answers "What's due in Hearth" only with
  "Hearth is locked. Open Hearth to see what's due." Reminder notifications
  still name the record.
- **Every current currency can be picked** (#905). The currency lists had 20;
  they now have all 154 in use, with the same 20 at the top. This covers
  records, your own preference, the household currency and the phone app, where
  Currency was a text box. A record saved in a currency that isn't listed keeps
  it. Amounts take, show and save as many decimals as their currency has: two
  for AUD, none for JPY, three for KWD. An amount with more is rounded when it's
  saved. Monthly figures from the Assistant and MCP are rounded the same way,
  where they always had two.
- **Ask Siri what's due, in the iPhone app's standalone mode** (#542).
  "What's due in Hearth" now says what's overdue and due in the next 30 days
  without opening the app, once the phone is unlocked. In connected mode it
  says to ask "Show what's due in Hearth", which opens the dashboard as
  before. The app keeps the answers in a small file that iOS encrypts while
  the phone is locked and that is left out of backups.
- **Delete your own account** (#836). My account has a new "Delete my
  account" row, for every member including read-only ones. It asks for your
  password, deletes your sign-in details, passkeys, settings and Assistant
  chats, and signs you out everywhere. This can't be undone, and it doesn't
  ask for a two-factor code. The household's records stay. The only admin has
  to make someone else an admin first, and someone who signs in with GitHub
  and has no password has to set one first.

### Changed
- **A release now includes the iPhone build.** `release.yml` starts
  `ios-testflight.yml` for the new tag and waits for it beside Docker and
  Android, so a release run is green only when the build was uploaded to
  TestFlight, and a failed iPhone build fails the run with a link to it. The
  GitHub Release, Docker image and Android files are still published by their
  own runs. If GitHub had no macOS runner, run the iOS workflow again against
  the tag (`docs/deployment/ios-testflight.md`).

- **The phone app's ID is now `com.cjak.hearth`**, on iPhone (bundle ID) and
  Android (application ID), replacing `com.hearthapp.app`. A test build
  installed under the old ID, including an Android APK from a GitHub release,
  is not updated by a new one: the new build installs beside it as a separate
  app with its own data. To carry standalone data across, export a backup in
  the old app, import it in the new one, then remove the old app. An app
  connected to a server needs the server address, any client certificate and
  the app lock set up again.

- **The phone app is built on Capacitor 9** (#991), up from 8, with every
  plugin moved to its matching version. The Android app now needs Android 8.0
  or later (it was 7.0), which Capacitor 9 requires, and on Android 14 and
  older it now draws behind the status and navigation bars, as it already
  did on newer phones. The iPhone app still needs iOS 16. Nothing else is
  meant to look or work differently. Building the apps now needs Node 24 and
  Gradle 9.8.2 (the Gradle wrapper fetches it). The Android app still targets Android 16
  rather than 17: an app that targets 17 has to ask before it can reach a
  server on the home network, and Hearth doesn't ask yet.
- **Staged Items keep a warranty's snooze and scan-review state (#380).**
  Groundwork for merging Warranties and Inventory into Items; nothing you
  can see changes yet. The staged copy of each warranty now keeps its
  snooze, whether a scan is still waiting for review, and who last edited
  it and when, and the migration check fails if any of them is missing.
  The step that hands a warranty's reminder history to its Item at the
  switch-over is built and tested, ready for the Items reminders to use.
  Rerunning the migration's backfill now repairs a staged copy that fell
  behind (a failed cleanup after a permanent delete, a lost file copy), and
  a document whose file was already missing no longer stops it: it is
  listed, and the migration check asks you to confirm how many are lost.
- **A contract with only a cost review has a Reminders card** (#675). A
  contract with no end date used to have no Reminders card, even while its
  cost review was sending reminders. Its page now shows the card, with when
  the next reminder goes out and the test button, like any other date.
- **Hearth's pages follow the iPhone's text size inside the app** (#815).
  When the iPhone app is connected to your server, the pages' text now grows
  and shrinks with the text size chosen in iOS Settings, up to twice its
  usual size. Spacing, icons and buttons keep their size, and the bottom
  bar's names grow a little and then stop so all five still fit. Android's
  app already enlarged the text itself. Browsers, the desktop and the
  default setting are unchanged. With bigger text, rows that would run off
  the screen wrap instead (Upcoming, Spending, Documents tabs, Wealth,
  settings rows), and fields grow taller. Not yet checked on a real iPhone
  or Android phone.
- **The phone app's text follows the phone's text-size setting** (#621). In
  its own (standalone) mode and on its first screens, text now grows and
  shrinks with the text size chosen in iOS Settings, as it already did with
  Android's font size. With the setting at its default nothing changes. With
  bigger text, buttons that sat side by side go onto more rows and the page
  leaves more room for the tab bar, so nothing is cut off or covered. On
  iPhone, tab names grow a little and then stop, as they do in iOS's own
  apps, so all five still fit, and text stops growing at twice its normal
  size. Not yet checked on a real iPhone or Android phone.
- **A vehicle's Reminders card follows its Due dates** (#675). The vehicle
  page now gets everything it shows from one place, which also decides the
  Reminders card: a date has a line there exactly when it is due on the page.
  The one visible difference: once a fixed-term contract that covered a
  vehicle's registration or insurance has ended, the card now says that date
  has passed, where it used to say nothing.

- **A property's Lease reminders card follows its lease banner** (#675). Once
  a fixed-term contract that covered the lease end has ended and the banner
  asks for the new lease end, the card now says that date has passed, and
  the note that reminders come from the linked contract is gone, since they
  no longer do.

- **Phone app: a tab bar drawn as each phone draws its own** (#951). In
  standalone mode, the current tab is shown on iPhone by the accent colour
  and a filled icon, and on Android by a filled icon with a pill behind it.
  The line along the top of the current tab is gone. On Android,
  every button, field and tab is now at least 48px tall and wide to press,
  as Android asks; on iPhone the least stays 44px.

- **Phone app: controls that look and feel like the phone's own** (#950). In
  standalone mode, Back is a drawn chevron with its label on iPhone and an
  arrow on Android, in place of typed characters in boxes. Switch mode has
  left the header of every screen and is in Settings and Help, where it
  already was. Choosing a file is a Choose file button with the file's name
  beside it. A delete asks in the phone's own sheet on iPhone, with Delete
  marked in red, and in the phone's own dialog on Android. Buttons, tabs and
  rows show when they are pressed, and a save or delete that went through
  gives a short tap. The apps now include Capacitor's Dialog, Action Sheet
  and Haptics plugins.

- **Phone app: the dashboard leads with what is due, and lists are rows (#949).** The standalone dashboard opens on the Needs attention list instead of a grid of count tiles. The counts are one line under it, the money figures are plain rows, and a "missing key details" row shows only when there is something to fix. Lists are full-width rows with dividers, and only an Overdue or Due soon row keeps its card. A list no longer repeats the record types above its filters: reach them from the tab bar and More, which stays marked while you are in a module. Filter chips are lighter pills, and the link beside the dashboard heading now opens Upcoming.

- **Plainer sentences in the web app** (#946, part 1). Sentences that used an
  em dash to tack on a clarification are now two short sentences or one plain
  one, across forms, settings, toasts and banners. The em dash is left only as
  the empty-value placeholder, and a unit test keeps it that way. The Tenancy
  label "Lease ended — set the new lease end" now reads "Lease ended: set the
  new lease end" on the web and in the phone app. On the web, currency options
  read "AUD · Australian Dollar" and a detail page's due line reads "Renews
  3 Jan (10 days left)."
- **Phone app: readable dates, money and status** (#948). Standalone cards and
  record screens read "Ends 30 Jun 2099 · $89.00 a month · Active" instead of
  "Ends 2099-06-30 · AUD 89 · ACTIVE", as the web app writes them. Money
  follows the phone's region and each amount's currency; dates read "Jun 30,
  2099" where the region puts the month first. Upload and deletion days are
  the day on the phone's clock. Stored values don't change.
- **Plainer messages and Help answers** (#946, part 2). Toasts and errors from
  settings, invites, imports and webhooks, the auto-fill notes on upload, and
  the Help answers no longer tack a clarification on with an em dash.
  Calendar and Upcoming entries, and the reminder card's list of uncovered
  records, read "Hatch · Registration" instead of "Hatch — Registration".
- **Less brochure copy** (#946, part 3). The sign-in page says "Sign in to
  Hearth" instead of "Welcome back". Subtitles that restated the page title
  are gone (Dashboard, Add a contract, Add a warranty, Add a property,
  Add a vehicle, and the Integrations and Reminders settings pages), the
  upload cards say "Upload an invoice to fill in the details" instead of
  "Save time: …", and the Modules, Security log, Passkeys, Upload documents
  and Assistant intros are shorter. In Needs attention, the Housekeeping list
  is headed "To update".

- **Contract and warranty cards say their date once** (#944). The badge
  already reads "Expires 1 Mar 2027" or "No end date", so the line under it
  no longer repeats it. Titles now have the card's full width and run to a
  second line instead of being cut short.
- **Costs read "a month", "a year"** (#944) instead of "/ monthly" and
  "/ annually", on the contract card, the contract page and its history.
- **After adding a member with a temporary password** (#944), the message
  also says what they need to sign in: this site's address, their email
  address and the temporary password.
- **Documents on a phone: filters behind one button** (#944). The "Belongs to"
  chips and the document type and sort menus filled the first screen. Below
  tablet width they are in the Filters sheet the Contracts and Warranties
  lists use, beside the search box, so the first document shows straight away.

- **Contracts and Warranties show as rows on a computer** (#952). From 1024px
  wide each record is one row with Name, Provider, Ends and Cost columns that
  line up, and each column sorts when you click its header (or press Enter or
  Space on it). The end date is said once per row. Phones and narrower
  tablets keep the cards, with the same search, filters and chips. A
  recurring cost sorts by what it comes to a month. Swipe to delete stays on
  the cards; on the rows, delete from the record's page.

- **Phone app: plainer standalone screens** (#947). The small capital line
  above every title ("Standalone", "Private local records") is gone, along
  with the "More Hearth" card and its "0.16 baseline tools" label. The
  dashboard now says "1 thing needs a look" or "Nothing needs attention", and
  the Spending, Import, Assistant, Help and Settings screens describe what
  they do instead of how the app is built. The purchase screen's price line,
  the Help heading "Needs a Hearth server" and the Upcoming summary are
  reworded the same way.
- **The web app looks more like Hearth** (#953). Sign-in and setup show the
  Hearth flame and name, drawn from the app icon, which the sidebar and phone
  header now use too. The name and page titles are set in Fraunces, a serif
  bundled with Hearth (no font is fetched from Google). The "Modules" and "Tools" headings in the navigation
  are gone, with a gap between the groups instead. Kinds, types and places
  and informational states (ETF, Media, Living room, Latest, Snoozed, Admin
  only) are plain grey text rather than pills, so pills mark states that need
  action. AI settings has a chip icon instead of
  sparkles. Wealth and Spending show the household's own currency as other
  pages do ("$1,716,279.17"), and other currencies with their code.

- **AI document extraction is asked more often** (#798). If you've set up an AI
  provider, a scan is now also sent to it when a contract, warranty or lease has
  no end date, or a warranty has no description, not only when fewer than two
  details were found. This sends more documents and can cost more; Household
  settings → AI & privacy lists exactly when. Details printed next to a clear
  label are kept over the AI's. A local Ollama server is asked in the same
  cases. Nothing is sent without a provider. A document waiting in the Inbox is
  sent at most once for each type you try, not each time the Inbox is opened;
  "Repeat scan" sends it again.
- **The privacy policy is linked in the apps and up to date** (#834). You can
  open it from Help, and in the phone app from the first screen, the purchase
  screen and Help. It now covers standalone mode, purchases, scanning,
  imports from AI tools, how long data is kept and how to delete it, and says
  who to contact.
- **The calendar feed shows the same events as Upcoming** (#674). It now
  includes Vehicle service records of every type (repairs, modifications and
  purchase documents too), past ones included, as it already did for a
  Property's maintenance records. A Tenancy whose linked Contract ends on the
  lease end has one event, the Contract's, instead of two on the same day.
  Everything else in the feed is unchanged, and events your calendar already
  has are updated in place.
- **The MCP server and the Assistant report Due entries for products and
  vehicles** (#674), as they already did for contracts. `list_products` and
  `list_vehicles` now give each record's `state` and its `due` entries (field,
  date, days left, state and label). These replace `daysUntilWarrantyEnd`,
  `daysUntilRegoExpiry`, `daysUntilInsuranceExpiry` and
  `daysUntilNextServiceDue`, so an MCP client that reads those fields needs
  updating. A date that a linked Contract covers has no entry on the Vehicle;
  the Contract reports it. Vehicles are listed newest first.
- **First-run setup asks for your currency** (#808), instead of assuming
  Australian dollars. It suggests the one for your browser's region, and
  saves your choice for the household and for you. Existing households keep
  their currency.
- **The Security log forgets a deleted member's email address after 90 days**
  (#836). It is then replaced by "Deleted member" throughout the log, whether
  they left or an admin removed them, including members removed before this
  version. An address a current member uses again is left alone. If it fails,
  the Security log page says so. Existing backups keep what they had.
- **The phone app asks for your currency the first time you use it without a
  server** (#818), instead of assuming Australian dollars. It suggests the
  one for the phone's region. The currency in Settings is now a list, with
  the web app's currencies. Phones already in use keep their currency, and
  restoring a backup on a new phone brings the backup's.
- **The upload screen is clearer, above all on a phone** (#792). Touch screens
  show a "Choose a photo or PDF" button instead of "Drag a file here". "File
  as" waits until the scan has finished, Save stays as "Saving…", and a saved
  file no longer says to review it: the list counts "1 saved". "Manufacturer"
  is now "Brand" on every screen, in the standalone app too.
- **Plainer words for reminders** (#793). "Turn on reminders" lists its options
  without numbers, because one is enough, and says ntfy is a free notification
  app. "Reminder health" is now "Reminders", and days read "30, 14, 7 and 1
  days before". Every member sees the dashboard's "Turn on reminders" row, not
  only admins, and the dashboard names the details that are missing.
- **Tidier date fields, document rows and setup** (#795). On a phone, date
  fields stay inside their card and say "Choose a date" while empty. The date
  is repeated underneath only when your browser writes dates in a different
  order from your household's format. Share and Delete on a document's row are
  now in its "⋮" menu, with labels. Setup has a "Show password" tick box.
- **"On for this phone"** (#796). In the phone app, a member who turned on
  reminders for their phone is told so, instead of that reminders can't be
  delivered. The household's own warning stays until email, push, ntfy or a
  webhook is set up. Standalone mode now says "Phone reminders" too.
- **On a phone, Back is in the top bar** (#816). Records, forms and other
  pages below a main page show a Back arrow where the Hearth logo was, and the
  separate "Back to …" row under the bar is gone. Main pages keep the logo, and
  tablets and computers look the same as before.
- **Connecting the phone app to a server is easier** (#794). You can type
  `hearth.example.com` without `https://`. If a `.local` or `.home.arpa`
  server doesn't answer over https, the app offers `http://` and says it isn't
  encrypted; it never switches by itself. Other addresses still need https, and
  the message now says why.
- **The phone app's standalone mode has icons on its bottom tabs** (#814).
  Dashboard, Contracts, Warranties, Documents and More each show the same
  icon as the web version's bottom bar, above the label.
  If Android's font size setting makes the labels too big to fit, they are cut
  short with "…" and every tab stays on the screen.
- **An empty dashboard offers everyday tasks** (#811). "Track car insurance",
  "Track a warranty" and "Track a contract" replace "Add a record manually" and
  the module buttons beside it. "Track car insurance" opens the contract form
  with that category chosen, whether or not Vehicles is on.
- **Android app: Hearth's flame in notifications and themed icons** (#839).
  Reminders showed Android's generic "i" icon. They now show the flame, in the
  accent colour, in both modes. On Android 13 and later the launcher icon has
  a themed version too.
- **Android app: the unused exact alarms permission is gone** (#840).
  Reminders use ordinary alarms, so one may arrive a little after 9:00. In
  connected mode, update your server before the app: with an older server,
  Android can open its "Alarms & reminders" settings when reminders update,
  and there's nothing to allow there.
- **Phone app: the launcher icon is blue, like the icon inside the app** (#629).
  The home-screen icon and the splash screens were still the old violet, on
  both iOS and Android. The Play Store images are blue too.

### Fixed

- **Phone app: deleting a trade works again** (#1041). In the app's own data mode, deleting a trade showed "row is not defined" and left its holding with the old units and cost. Deleting a holding or portfolio that had trades stopped part-way and left some of them behind. All three now delete fully, and the holding is worked out again.
- **Phone app: deleting a record no longer leaves others linked to it** (#1038). In the app's own data mode, a warranty kept pointing at a deleted property and showed "Property: Record"; the same went for an item whose warranty was deleted and a tenancy whose contract was deleted. Deleting a property, vehicle, warranty or contract now clears those links, and a link left over from before is no longer shown.
- **Search's Overdue filter now finds a vehicle whose cover has run out** (#994). A vehicle with no insurance or registration date of its own is overdue once the fixed-term contract that covered it ends. The dashboard and reminders said so, but Search's Overdue filter left it out. The Contracts and Warranties lists' due chips and Search's due filters now read the same list of what's due as the dashboard, Upcoming and reminders, so they can't disagree.
- **Phone app: a warranty no longer names its property while Properties is hidden** (#1035). In the app's own data mode, the warranty still showed the linked property, and its form listed every property. Both are gone while the module is hidden. The link is kept, saving the warranty keeps it too, and the property shows again when the module is back. Upcoming also listed trip bookings while Travel was hidden, and recently deleted documents named the record of a hidden module; both now leave them out until the module is shown again.
- **A contract's page no longer shows a vehicle it has nothing to do with** (#1028). The note that a vehicle's own date applies again came from the page's address, so an address edited by hand could show any vehicle's name and date. The note now shows only after a save that really stopped the contract covering that date. And while Vehicles or Home is switched off, a contract's page no longer shows its linked vehicle, property or tenancy.
- **A switched-off module's records no longer show on the Contracts list or a warranty's page** (#1030). While Vehicles is off, the Contracts list no longer says which vehicle a contract covers. While Home or Inventory is off, a warranty's page no longer shows its linked property or the items that use it. The links are kept, and show again when the module is switched back on.
- **Deleting your own account no longer writes an error to the server log** (#1023). The sign-out that follows tried to record the ended session for an account that was already gone. The account was deleted and signed out either way; only the log was wrong.
- **Scanned fields you already confirmed no longer come back for review** (#1001). Saving a contract or warranty after a scan confirms what the scan filled in, but those fields were kept as waiting behind the scenes. If the record was later scanned again and saved for later review, they showed up in the review panel and on Quick check as scanned, even where you had since typed the value yourself. Only the fields the latest scan filled in are listed now. Fields left over from earlier saves are cleared on upgrade, except on a record that is waiting for review at that moment, which keeps its list until it is confirmed once.
- **The ⋮ menu closes after a status change** (#996). Confirming "Mark as cancelled" or "Mark as active" from a contract's ⋮ menu left the menu open over the page. It now closes and focus goes back to the ⋮ button. The same goes for a delete confirmed from a row's ⋮ menu, including one queued while offline. Backing out of the confirmation leaves the menu open, as before.
- **Signing out in one tab reloads the other tabs once** (#927). A tab told more than once started a second reload that cut off the first.
- **Vehicle buttons on the dashboard say what they do (#936).** "Book service", "Renew registration" and "Renew insurance" booked and renewed nothing: they opened the whole Edit vehicle form. They now read "Update service date", "Update registration" and "Update insurance", and open the form at that date with a line saying what to enter.
- **Clearer wording when cancelling a contract** (#938). The dashboard button
  says "Mark cancelled", and the confirmation's way out says "Keep contract"
  instead of "Cancel" ("Keep cancelled" when marking it active again). The
  toast afterwards says "Contract cancelled." or "Contract reactivated.", not
  "Removed.", and stopping a property's tenancy tracking says "Stopped
  tracking tenancy.".
- **Red confirm buttons only where something is deleted** (#997). Confirming
  "Mark as active", "Mark as cancelled" or "Stop tracking tenancy" now uses
  the normal primary button. Deletes and removes keep the red one.
- **Search lists warranties under "Warranties"** (#940), as the navigation
  does, not "Products", and properties under "Properties". The warranties
  PDF export is titled "Warranties Export".
- **Phone app: a turned-off Vehicles module no longer shows in Upcoming** (#943). A vehicle saved before Vehicles was turned off still had its dates listed there.
- **Contracts saved from an upload now have a billing frequency and renewal
  type** (#937). Upload documents and the Inbox review ask for both, and pick
  the frequency the document states ("Monthly premium"), marked Auto. When a
  document names more than one, the one beside the amount wins, or none is
  picked. Left blank, a note says the cost won't be counted. Before,
  every such contract had no frequency, so its cost was left out of the
  monthly total and Spending, and it was always Manual renewal. A contract
  with a cost but no frequency now says so on its page, with a link to add
  one. On Spending, the line about contracts that renew manually now leads
  with the Next 12 months total if they are renewed.

- **Test releases such as `v0.24.0-rc.1` now build** (#931). The Android build
  failed on the suffix, and GitHub would have listed the test release as the
  latest one. It is now marked as a pre-release. Android version codes have two
  more digits, so a test release and the final version get different codes.

- **Phone app: reminders for a contract's end date once its cancel-by date has
  passed** (#933). In standalone mode, a contract with a notice period only had
  reminders scheduled for the cancel-by date. Those for the end date are now
  scheduled with them, unless the contract auto-renews.
- **Phone app: nothing is missed while Hearth is locked** (#934). A message
  about a restore, backup or save that finished meanwhile shows after
  unlocking, and notifications turned back on in the phone's Settings are
  noticed.
- **One member's notifications no longer count for everyone** (#800). When one
  member turned on push, Hearth treated reminders as set up for the whole
  household and warned nobody else. Push now counts only for the member who has
  it, and so do reminder emails. ntfy and webhooks reach the household, so they
  still count for everyone, on the dashboard too. If others get reminders and
  you don't, record pages, "Turn on reminders" and the dashboard's row say so.
  In the phone app they say you get reminders only on this phone if its own
  reminders are on.
  If you turned your own reminder emails off, you aren't warned:
  "Turn on reminders" just says "Reminders are off for you", with a link to
  turn them on.
- **Document scans read amounts in every currency the app offers** (#910), on
  the server and in the phone app's standalone mode. A scan used to need a
  sign such as `$` or one of seven codes, so "CHF 45.00", "45.00 PLN" and
  "kr 450" were left blank. "KWD 1.234" is now read as 1.234. Codes that are
  also words, such as ALL and TRY, count only beside an amount with
  decimals or thousands separators.
- **A scanned amount comes with its currency** (#920). A receipt for EUR 45.00
  was filled in as 45.00 in your own currency. When the document gives a
  currency code, £ or €, the scan now fills in Currency too, and marks it like
  the other fields. A sign that several currencies share, such as `$`, leaves
  Currency as it was, and a currency you picked is never replaced. Renewing a
  contract keeps its currency, so a scan there says when the document's is
  different, and so do the phone app's contract and warranty forms, which save
  in your default currency. Quick check and the panel for reviewing a scan
  later show the currency beside the amount.
- **Currency stays as chosen when a form can't be saved** (#920). After an
  error such as an end date before the start date, Currency went back to its
  first value without saying so, and the next save used that.
- **The current tenant is the one on the latest lease** (#880). If you entered
  an older tenancy after the running one, the MCP server and the Assistant
  named the past tenant, and the Tenancy page marked that lease as Current. In
  the phone app without a server, a property's page could show the lease that
  ends first. All of them now go by the lease that started latest, and show no
  current tenant for a Property that is Archived or that you don't rent out.
- **Scanning a receipt as an Item no longer takes the shop's name as the brand**
  (#802). The brand now comes from a "Brand:" or "Manufacturer:" line, as for a
  warranty, and the model and serial number are read too.
- **Clearer feedback in a few places** (#819).
  - My account → Notifications says "Email not set up", not "Email on", when
    the server can't send email.
  - "Notify this device" says "Turning on…" as soon as you press it, until the
    confirmation appears.
  - Upload's back link returns to the page you opened it from, such as
    Warranties.
  - When Upcoming has nothing in the range you picked, it names the next event
    and links to a range that shows it.
- **Removing a member who has added records works again** (#907). It failed
  with an error once the member had added anything. Their records stay, and
  say "Added by a former member". Two admins
  changing each other's role at the same moment can no longer leave the
  household without an admin.
- **No blank records in the iPhone app's standalone mode** (#782). Every list
  started with an empty card, because the iOS database plugin puts a row of
  column names before its results and the app took it for a record. The same
  row broke renewing a contract, restoring or deleting a document from
  Recently deleted, the saved name and currency, and backups. A backup made
  on an iPhone before this fix can be restored again.
- **No stray capitals in the middle of sentences** (#807). "No Reminder is
  scheduled", "No Items yet" and the like now read "No reminder is scheduled"
  and "No items yet", on the web and in standalone mode. The PDF of a
  portfolio's trades is now titled "Portfolio trade history".
- **Date fields stay inside their card in the iPhone app's standalone mode**
  (#901). iOS drew them wider than the other fields, past the edge of the form.
- **Upcoming's calendar button no longer covers the heading on a narrow
  phone** (#889). On phones it now sits under the text, as on other pages.
- **The phone app says when notifications are off in the phone's Settings**
  (#898). If you turned on reminders for your phone and later turned off
  Hearth's notifications in the phone's own Settings, Hearth went on saying
  reminders were on. It now says notifications are off and where to turn them
  on, in standalone mode too. Once they're back on, opening Hearth schedules
  your reminders again. In a browser, Turn on reminders notices when
  notifications are blocked or allowed again without a reload.
- **The Inbox keeps what you typed when two scans overlap** (#789). If a
  document was scanned twice at once, such as after changing its type, the
  slower scan could overwrite your edits. Only the newest scan now fills in
  the row.
- **The iPhone app's header no longer sits under the clock** (#783). The logo
  and Search were drawn behind the status bar, so Search couldn't be tapped.
  Pages now keep clear of the status bar, the notch and the home indicator,
  on iPads and in landscape too. The offline message now sits below the
  header instead of over it.
- **Hearth says why a contract gets no reminders** (#806). A contract that
  renews by itself is reminded about before its notice deadline, so without a
  notice period it got no reminders and nothing said so. The form now has a
  note beside the notice period, which also asks for the end date when that is
  missing, and the record page gives the reason with an
  "Add notice period" link. It also says when a notice deadline or a date has
  passed. The phone app's standalone mode shows the same, and its contract form
  now has the renewal type and notice period.
- **Hearth says when a missing end date means no reminders** (#789). A
  contract or warranty with a blank end date now shows a short note on every
  form, Upload and the Inbox included, and the saved record has an "Add end
  date" button. You can still save without one. The saved page of a
  contract that renews automatically doesn't ask.
- **"Reminders can't be delivered yet" now links to Turn on reminders** (#809),
  and so does a test reminder that fails. If only a webhook is set up, the
  test says it can't check that. Everyone gets the link, because
  anyone can turn on notifications for their own device. ntfy is now called
  "the ntfy app".
- **Dashboard buttons stay inside their card on a small phone** (#897). On a
  320px wide screen a row with several buttons, such as Cancel, Snooze and
  Renew, ran past the card's edge. The buttons now wrap onto a second line.
- **Fields and small controls are easier to tap on a phone** (#838). On a
  touch screen, text fields and menus are 44px tall instead of 36px, and
  checkboxes, document links and buttons, tabs, "Details" and other links
  that stand on their own have a tap area of at least 44px that doesn't
  reach over the next one. With a mouse nothing changes.
- **A locked-out admin can get back in** (#810). With no email set up and no
  other admin, a forgotten password had no way back short of editing the
  database. A new command, `node scripts/reset-password.mjs <email>`, run on
  the server, prints a reset link that works once, for 30 minutes. It leaves
  two-factor authentication on unless you add `--disable-2fa`. The sign-in
  page now points admins to the steps in the README, "Locked out of your own
  Hearth?". If you use the command and then go back to an older version,
  Household settings → Security won't load there until you update again.
- **A scan that was refused no longer reads as one that found nothing** (#827).
  Past the scan limit, the Inbox and Upload said they couldn't detect anything
  in the document. They now say it wasn't scanned and when to scan again, and
  have a "Scan again" button that keeps what you typed.
- **List cards stay readable with the Assistant panel open** (#772). The
  card grids chose their columns from the window width, so with the panel
  open a 1280px window fitted three cards into about 600px and cut titles
  down to one letter. Every list (contracts, warranties, items, properties,
  vehicles, trips, wealth) now fits as many columns as the space beside the
  panel allows, keeping each card at least 18rem wide.
- **Docker Compose no longer defaults APP_URL to localhost** (#773). The
  default made a stock install count APP_URL as set, so reminder emails,
  pushes and password resets carried localhost links that open nothing on
  another device. Both Compose files and `.env.example` now leave it empty.
  Until it's set, reminders leave their links out, password-reset emails and
  invitations aren't sent, and Settings asks you to set it. If you use Hearth
  only on the server itself and rely on passkeys, set APP_URL in `.env` to the
  address you open: `http://localhost:3000`, or `https://localhost` with
  `docker-compose.https.yml`.
- **Uploaded records are saved in your currency, not always AUD** (#817). Upload,
  the Inbox and the Item form now have a Currency field, starting on your
  preferred currency. Editing an Item no longer resets it to AUD. MCP imports
  that name no currency use the household's, and the Assistant uses yours.
  Records already saved aren't changed: if you don't use AUD, check the ones you
  uploaded, and your Items.
- **Close buttons are back in their corner** (#886). The X on the dashboard's
  getting-started card and on the welcome banner sat on a row of its own above
  the text.
- **Trip, warranty and property cards keep their footer values apart** (#774).
  On narrower cards a trip's date range ran into its segment count, and a
  warranty's end date into its price, or they wrapped mid-value. The two now
  keep a gap and, when there isn't room, sit on separate lines.
- **Bottom bar labels no longer run together on a small phone** (#887). At
  320px wide, "Warranties" and "Upcoming" touched and "Dashboard" met the
  screen edge. If Android's font size setting makes them too big to fit,
  they are cut short with "…" and every tab stays on the screen.
- **Phone app, on-device mode: three fixes to match the web app** (#676).
  Needs attention lists a Contract or Warranty that Needs review and is also
  Due under both, where it used to hide that it was Due. "Missing key
  details" finds Items with no serial number in the Inventory list. During
  New Zealand daylight time (UTC+13) and further east, device reminders no
  longer go out a day early.
- **iOS app: the privacy manifest declares UserDefaults** (#835). The app
  keeps the saved server address there. App Store Connect can refuse an
  upload that doesn't declare it.
- **Plainer wording** (#820). "Rego" is now "Registration" everywhere, and a
  vehicle's dates read "Registration expires" and "Insurance expires". The
  contract number is called "Policy number" for car, home, strata, health and
  life insurance, including on the Assistant's cards and in Imports. A
  vehicle's "Label" is now its "Name". Also reworded: the strata insurance
  category, the default reminder choice, two-factor on a server without an
  encryption key ("Needs server setup") and who can see a record. Search no
  longer shows a "№" sign.
  **If you use the vehicle CSV export in a spreadsheet or script:** the
  columns "Rego expiry" and "Rego expiry (own date)" are now "Registration
  expiry" and "Registration expiry (own date)". Their order and contents are
  the same. Calendar feed entries now say "registration expires" instead of
  "rego expires".
- **The calendar feed no longer hands out localhost links** (#760). Without
  APP_URL, the subscribe URL and the links in the feed's events pointed at
  http://localhost:3000, which only works on the server itself. The feed now
  leaves record links out, and Calendar feed asks you to set APP_URL before
  creating a feed. An existing feed keeps working and can still be revoked.
  When APP_URL is set to localhost, which is the Docker Compose default,
  Calendar feed still creates the feed but warns that only a calendar on the
  server itself can open it.
- **Native features work in the phone app on http:// servers again** (#787).
  Since the Capacitor 8.7.1 update, the app ignored every native call from a
  server on plain http, so "Notify this phone" greyed out and never answered.
  The app now accepts them from the server address you connected to. On
  Android, a server on its own port (such as :3000) never saw the app's
  native features at all; now it does, and reminders there no longer need the
  "Alarms & reminders" permission. If the app doesn't respond, Hearth now
  says so instead of waiting forever.
- **Documents no longer show "extracting" for ever when extraction keeps
  failing** (#763). A Contract, warranty or Inbox Document whose text
  extraction failed on all three attempts, for example because its file is
  missing after a partial restore, stayed pending with nothing queued for
  it. It is now marked failed, like other Documents.
- **Screen readers can name every control** (#837). The sort menu on Documents,
  and the phone app's file pickers, had no name. Upcoming's 30, 60 and 90 day
  links now say which one is on. Wide tables on Spending and the trade import
  can be scrolled from the keyboard. Every page and every screen of the phone
  app has one main area, and headings no longer skip a level.
- **Android app: the Back button works on the app's own screens** (#833). On
  Connect, the purchase screen and throughout standalone mode, Back did
  nothing. It now does what the on-screen Back does, and leaves the app from
  the first screen or a main tab.
- **No Vehicle Reminders while the Vehicles module is off (#674).** Turning
  Vehicles off hid them everywhere except the Reminder scheduler, Reminder
  health and the test Reminder, which kept reminding about their rego,
  insurance and service dates. These now load Due records through the same
  module, which applies the module gates, Trash and Archived filters once.
  The standalone phone app had the same gap in its device Reminders and now
  drops them when Vehicles is hidden. Turning Vehicles back on brings the
  Reminders back.
- **A member's role is readable on a phone** (#859). In Settings, Members, the
  role menu, Save and Remove now sit under the member's name when there isn't
  room beside it. The menu used to be squeezed until it looked empty.
- **Scanning a receipt keeps its warranty details** (#788). "Manufacturer
  warranty: 24 months" was read as the brand, and the printed warranty end
  date was missed. Upload and the Inbox now also show and save the model,
  serial number and vendor. When only a length is printed, Hearth offers the
  end date it gives as a button. Add warranty no longer fills in an end date
  12 months after purchase. The standalone app reads receipts the same way.
- **Assistant: a re-opened conversation shows its past proposals as expired
  (#610).** A proposal card ("add this contract?") lived only in the page
  that received it, so reloading or switching conversations made it vanish
  while the reply still said a card was waiting. Each past proposal now comes
  back as a read-only note under its reply, saying it can't be confirmed
  there any more: if you confirmed it before it's already saved, and if not,
  ask again. An old card can't save stale details over newer edits. A
  proposal from a reply you stopped doesn't come back.
- **The "saved" message no longer covers Save changes in Settings** (#860).
  It now appears above the bar, so you can save again straight away.
- **The iOS app opens on iOS 27 when built with Xcode 27** (#823). It quit at
  launch because the iOS 27 SDK requires the scene life cycle, which the app
  now uses. If the app can't restart to use a new server address, it now says
  so instead of doing nothing.
- **Passkeys stay off until APP_URL is set (#628).** A passkey is tied to
  APP_URL's hostname. Without APP_URL, adding one failed with "Passkey
  registration failed", or, on localhost, saved a passkey that stopped working
  once APP_URL was set. Settings → Passkeys now says to set APP_URL instead of
  offering Register, and the passkey sign-in and registration endpoints refuse
  with the same reason. The same goes when APP_URL names another address than
  the one you opened Hearth at, as with the Docker Compose default
  (`http://localhost:3000`) opened at a LAN address. Passkeys registered on
  localhost without APP_URL can't be used to sign in until APP_URL is set to
  that address (sign in with your password meanwhile); they stay listed in
  Settings → Passkeys, where you can remove them.
- **The phone app says up front what costs money** (#791). "Use on this
  device" now says it's a one-time purchase, and "Connect to my server" that
  it's free. If the store can't be reached, the app explains it in plain
  words with a Try again button instead of showing the purchase library's
  error.
- **Fields no longer make an iPhone zoom in** (#790). iOS zooms the page when
  a field's text is smaller than 16px, and leaves it zoomed. Fields are now
  16px on touch screens; with a mouse they look the same as before.
- **Phone app without a server: the searches the Assistant suggests now find
  something** (#877). "Warranty", "contract", "portfolio" and the other names
  for a kind of record list those records, and "rego", "registration" and
  "insurance" find vehicles with that date. Search does the same. Records and
  files that contain the word itself still come first.
- **The mobile app connects to your server the first time** (#781). After
  you entered an address, the app always said "Could not reach" on iOS, even
  with the server up, until you closed and reopened it. Saving the address
  reloads the app, and the reloaded page mistook the first page's attempt for
  a failed one.

### Security

- **Signing out ends that session on the server** (#1013). Sign out removed
  the session from the browser, but the server went on accepting it until it
  expired. A session that was signed out is now refused from then on. Your
  other browsers and devices stay signed in. A session that began before this
  update is signed out everywhere the first time you choose Sign out.

- **The most common passwords are refused** (#944). Setting up Hearth, adding a
  member, changing a password, and a reset or invitation link all refuse about
  a hundred of the passwords people reach for first (`password123`,
  `qwertyuiop` and the like), whatever their capitals, and refuse an account's
  own email address as its password. Passwords already in use are not affected.

- **A temporary password must be changed at first sign-in** (#939). When an
  admin adds a member and chooses a "Temporary password" for them (households
  without email set up), that member is now asked to choose their own password
  the first time they sign in. Until they do, they can't open any other page
  or sync. This applies to anyone added with a temporary password, admins
  included. Members who already exist are not asked.
- **An admin can set a new password for a member who is locked out** (#939).
  Household settings, Members has "Set new password" for members and
  read-only users. The member is signed out everywhere and chooses their own
  password when they next sign in; their passkeys and two-factor stay, and
  any reset or invitation link they still had stops working. The admin enters
  their own password to confirm. It is written to the Security log. Another
  admin's password is still reset with the server's reset-password command.

- **A server's pages can use only the phone features Hearth needs.** In the
  phone app, pages from your server can now use notifications and the network
  status, and nothing else built into the app. The app's own pages work as
  before.
- **Android app: the client certificate is protected by the phone's own
  keystore** (#757). The app kept an imported client certificate (mTLS) in
  its private storage under a password that was the same in every install. It
  is now encrypted with a key made in the Android Keystore, which can't be
  copied off the phone. A certificate you imported earlier is moved the first
  time your server asks for it, and the old copy is deleted. If it can't be
  moved, it keeps working, and the app says so and tries again next time. If
  it can't be read, the app asks you to import it again. A newly imported
  certificate is now used without restarting the app. The iPhone app already
  uses the Keychain.
- **Webhooks, ntfy and Web Push connect only to an address that passed the
  outbound check** (#709). The check looked up the destination's name, and
  then the request looked it up again, so a name that changed its answer in
  between (DNS rebinding) could reach a cloud metadata address, or a local
  one with BLOCK_PRIVATE_NETWORK_TARGETS set. The connection now makes the
  check itself, and the delivery log says "Refused to deliver" with the
  reason. These requests now connect directly, so an HTTP(S)_PROXY or
  NODE_USE_ENV_PROXY setting doesn't apply to them. A name with any metadata
  address among its answers is refused.

- **Outbound requests don't follow redirects** (#709). Webhooks, ntfy and AI
  provider calls (including Ollama) checked the configured URL but then
  followed any redirect, so an endpoint could bounce the request, body and
  signature included, to a cloud metadata or LAN address the check refuses.
  A redirect now counts as a failure: webhook and ntfy logs and the Ollama
  connection test say "HTTP 302: redirects aren't followed", and AI
  extraction falls back as for any other error. If one of your URLs relied
  on a redirect, such as http to https, save the final URL instead. Webhook
  and ntfy requests now time out after 10 seconds and read at most 64 KB of
  the reply. IPv6 addresses that carry an IPv4 address (NAT64, 6to4, SIIT,
  IPv4-compatible) are now judged by that IPv4 address, and local-use NAT64
  (64:ff9b:1::/48) counts as a local address.
- **AI provider calls, including Ollama, connect only to an address that
  passed the outbound check** (#769), as webhooks, ntfy and Web Push do
  (#709). A refused address is now given as the reason in the Ollama
  connection test. An Ollama on your own network works as before, unless
  BLOCK_PRIVATE_NETWORK_TARGETS is set. Without AI_EGRESS_PROXY_URL these
  calls connect directly, so an HTTP(S)_PROXY or NODE_USE_ENV_PROXY setting
  no longer applies to them. If Hearth can only reach the internet through a
  proxy, set AI_EGRESS_PROXY_URL to it before updating. With it set, nothing
  changes.
- **Mobile app: a server's pages can no longer reset the app, and need your
  yes to start a certificate import (#732).** The connected server's pages
  could reach the native ServerConfig plugin and, by moving to the app's own
  setup page at the right moment, pass its setup-screen check. The unused
  "forget the saved server" call is gone. Importing a client certificate now
  asks first in a native dialog, one at a time, as switching servers already
  does. A page can still make that question appear, so only answer it if you
  chose Import certificate yourself.
- **Mobile app: the server address is checked more strictly (#733).** Android
  accepted hosts such as `exa mple.com` or `a..b`. Both apps now refuse
  empty labels, spaces, other stray characters and malformed IPv6 addresses
  in the host, and check internationalised names in the same (ASCII) form.
  When the app refuses a server address or a certificate, it shows the
  reason, even if the reason contains the word "cancel". Before, any such error read as
  "Server not changed."
- **The Docker image's Prisma CLI no longer ships a vulnerable mysql2**
  (GHSA-f763-mv98-7rv9, SQL injection, fixed in 3.25.0). Hearth only talks
  to SQLite, so the MySQL driver Prisma bundles was never used, but the image
  scan flags it. The `mysql2` override is now `^3.25.0` in both
  `package.json` and `docker/migrate/package.json`.

## [0.22.1] - 2026-12-20

### Security

- **An SFTP host key fingerprint setting with no fingerprints in it no longer
  turns host key checks off (#739).** A value of commas or spaces alone (for
  example `BACKUP_SFTP_HOST_KEY_FINGERPRINT=","`) was read as unset, so
  backups connected to any server. It's now refused like any other invalid
  fingerprint, and a fingerprint with more than one `=` of padding is
  invalid too. The allowed senders list for email intake had the same flaw,
  where a value of separators alone allowed everyone; it now stops mail being
  checked until the list is fixed, as any invalid entry does. **If SFTP
  backups or email intake stop after upgrading,** check the host key
  fingerprint (Settings → Backups, or `BACKUP_SFTP_HOST_KEY_FINGERPRINT`) and
  the allowed senders (Settings → Document ingestion, or
  `EMAIL_INGEST_ALLOWED_SENDERS`): one of them holds only commas or spaces.
  Clear it, or enter real values.
- **Email intake checks every address in a From group (#735).** A From
  header such as `me@allowed.example, Team: stranger@x.example;` only had
  its first address checked, so a stranger could ride along with an allowed
  sender.
- **A failure to encrypt stored secrets at startup now shows in Settings →
  Security (#740).** When `ENCRYPTION_KEY` is set, Hearth encrypts webhook
  and settings secrets that were saved before it at startup. If that failed,
  for example on a locked database, the only trace was a console line and the
  secrets stayed unencrypted. Settings → Security now shows a warning while
  it's still the case, even if the database also refused to record it, and
  logs "Stored secrets couldn't be encrypted" once a day while it keeps
  happening. Neither includes the error text, which can contain stored
  values. Restarting Hearth tries again.
- **Docker image: sqlite from Alpine edge (#752).** CVE-2026-119586 (HIGH) is
  fixed in sqlite 3.55.0-r0, which only Alpine edge has, so the image now
  takes `sqlite-libs` from there. busybox's CVE-2026-124747 (HIGH) is fixed
  in 1.38.0-r12, which the image now requires from edge for both amd64 and
  arm64.

### Fixed

- **Recording a skipped sender no longer moves the email intake schedule
  (#736).** The list of recently skipped senders is saved alongside the email
  intake settings, so each skip counted as a settings change and pushed the
  schedule's start time forward. A missed run, such as a daily check the
  server slept through, could then be skipped instead of made up.

## [0.22.0] - 2026-12-16

### Added

- **Run every scheduled job from an external scheduler (#481).** One
  `POST /api/cron` call now queues and runs every job that's due, not only
  the reminder check: backups and email ingestion when they're set up, and
  price refreshes when Wealth is on. It uses the same decision as the
  built-in scheduler, so the two can't disagree and overlapping calls run each
  job once. The reminder check still runs on every call. The response gains an
  `enqueued` list. Set `DISABLE_INTERNAL_SCHEDULER=true` to turn the built-in
  scheduler off when you call `/api/cron` yourself; see the README. Docker
  installs with no `CRON_SECRET` behave as before, with one change: a price
  refresh that was missed is now caught up, and it only runs while Wealth is
  on. `/api/cron` and `/api/backup` also compare the secret in constant time.

- **Siri and Shortcuts on iOS (#533).** Three App Shortcuts appear in the
  Shortcuts app with no setup: "Add a contract in Hearth", "Add a product in
  Hearth" and "What's due in Hearth" (or "Show what's due in Hearth"). Each
  opens the app on that screen: in connected mode the WebView goes to
  `/contracts/new`, `/products/new` or `/dashboard` on your server; in
  standalone mode the shell opens the add form or the dashboard. If the app
  isn't ready (mode picker, standalone not purchased, server unreachable, or
  a form with unsaved input, in standalone or on your server), the shortcut
  just opens the app. The route is held in memory only and never replayed
  on a later launch. The iOS deployment target is now iOS 16.0 (App Intents
  needs it). No SiriKit entitlement, App Group or URL scheme. An unsigned iOS simulator build now
  runs on pull requests that touch the iOS shell (`ios-check.yml`).

### Changed

- **Short release notes.** A GitHub Release now shows the short note from
  `docs/releases/vX.Y.Z.md`, with a link to the full CHANGELOG section,
  instead of the whole section and a list of every PR. Without a note,
  `release.yml` warns and falls back to the old body (README → Releasing).

### Security

- **Mobile app hardening** (#712). The client certificate (mTLS) is only
  offered to the saved Hearth server (host and port), not to any other host
  that asks. The
  native server-address setting now checks the address itself (https, or
  http only to a local hostname) and only accepts changes, and certificate
  imports, from the app's own setup screen, not from the server's pages;
  switching to a different server (another host, port or scheme) also asks
  in a native dialog. Forgetting the saved server doesn't ask, since it only
  takes the app back to its setup screen. A
  restored standalone backup can no longer give a document a file type
  uploads don't allow; such documents open as plain downloads.
- **Forwarding headers are only trusted with `TRUST_PROXY=true`** (#708).
  Sign-in, password re-confirmation, password reset, passkey and MCP limits
  used to key on the first `X-Forwarded-For` entry, which a client reaching
  port 3000 directly writes itself, so changing it on every request skipped
  the limits; the Security log showed that made-up address too. The header
  is now ignored unless `TRUST_PROXY=true`, and then the last entry (the one
  your proxy added) is used, if it is an IP address. The HTTPS compose file
  sets it. **If you run your own reverse proxy, set `TRUST_PROXY=true`.**
  Without it Hearth can't tell clients apart, so the Security log shows
  "unknown" and limits that would key on the address change instead: sign-in
  is limited per account only, password reset requests per email, and the
  passkey and MCP limits are shared by every client with higher caps, so one
  client can't lock everyone else out. One account's wrong passwords are
  capped at 50 per 15 minutes across all addresses; past that, sign-in for
  that account pauses, the right password included, and the Security log
  says so. Re-entering the password for a sensitive change (password,
  two-factor, passkeys) has its own limit per member, so that pause doesn't
  stop a signed-in member from securing their account. Reset requests are
  always capped per email too, so rotating addresses can't flood one inbox.
  Expired passkey challenges are deleted on the daily scheduler tick.
- **Email ingestion can be limited to known senders** (#711). Settings,
  Ingestion has a new "Allowed senders" field (or set
  `EMAIL_INGEST_ALLOWED_SENDERS`): addresses or `@domains`. Mail from anyone
  else is marked read and skipped, so strangers can't fill the Inbox or use
  OCR time; the settings page lists the last 10 senders skipped, and marking
  a message unread brings it in once the list is fixed. If the list has an
  entry that isn't an address or `@domain`, no mail is checked (it stays
  unread) and the settings page says why. Use a mailbox kept for Hearth, not
  a personal inbox. From addresses can be forged, so the list keeps out
  strangers, not a determined attacker. An empty field falls back to
  `EMAIL_INGEST_ALLOWED_SENDERS`; if both are empty, any sender is accepted,
  as before.
- **Property map popups show the property's label as text** (#711), not as
  HTML.
- **SFTP backups can check the server's host key** (#710). Settings,
  Backups has a new "Host key fingerprint" field (or set
  `BACKUP_SFTP_HOST_KEY_FINGERPRINT`): the server's SHA256 fingerprints, read
  on the server itself, one per key type. When it's filled in, Hearth refuses
  to log in or upload if the server presents any other key, so a redirected or
  spoofed host can't collect the backup or the credentials. Left empty, any key
  is still accepted, as before.
- **Secret settings saved before `ENCRYPTION_KEY` was set are now encrypted at
  startup** (#710). Previously they stayed in plain text in the database until
  someone saved them again.
- **CI and agent tooling no longer run whatever upstream publishes next**
  (#713). The Codacy coverage upload downloads a pinned reporter release and
  checks its SHA-512 instead of piping Codacy's latest install script into
  bash, and the Codex MCP server packages in `.codex/config.toml` are pinned
  to exact versions (their own dependencies still resolve at install time).
- **cross-spawn → 7.1.2** (CVE-2026-137197, CVE-2026-137198, high;
  CVE-2026-137199, critical), in the app and the Docker migrate image.
- **busybox 1.38 from Alpine edge (CVE-2026-140044, high).** The Docker
  image now takes `busybox`, `busybox-binsh` and `ssl_client` 1.38.0-r9 or
  later from edge, the way it took giflib and zlib before v3.24 caught up.
  Drop it once v3.24 ships the fix.

- **Field extraction no longer stalls on very long lines** (#711). The
  labelled-value patterns took time quadratic in a line's length, so one huge
  line in an uploaded or emailed document could block the server; lines over
  500 characters are now skipped when looking for a labelled value, and only
  the first 200 labelled lines are tried. The email-address pattern and the
  parser for AI providers' JSON replies had the same problem and are fixed.
- **Backup pruning only deletes Hearth's own backups** (#710). Local, SFTP
  and S3 pruning used to remove every file in the backup directory (or
  under the bucket's `backups/` prefix) beyond the newest N; they now only
  consider `contracts-<timestamp>.db.enc` files. Copies you renamed by hand
  are left alone, so clear those out yourself. S3 pruning also reads every
  page of the listing, so a bucket with over 1,000 backups keeps the newest.
- **Two-factor codes work once** (#708). A code that has signed in, or
  one older than it, is refused, and a recovery code sent twice at once
  is accepted only once. The code you type to turn two-factor on counts as used,
  so to sign in straight afterwards, wait for the next code.
- **Adding a passkey asks for your password** (#703). A passkey signs
  in on its own, so a signed-in session is no longer enough to add one.
  Resetting a forgotten password now also removes the account's passkeys;
  add them again after signing in. Changing your password while signed in
  keeps them, and the sign-in page says so.
- **Turning on two-factor asks for your password** (#708), so a
  signed-in session alone can't put an authenticator on the account and
  lock its member out. It also can't replace an authenticator that's
  already on: turn it off first. Wrong passwords when turning two-factor
  on or off, or changing your password, now count towards the sign-in
  limit for that account.
- **Sign-in throttle on every route** (#702). The password and TOTP attempt
  limits are now enforced in the credentials provider itself, so a client
  posting straight to NextAuth's credentials callback gets the same limits
  and Security log entries as the login form.
- **`docker-compose.https.yml` now passes `SETUP_TOKEN`** (#704), and the
  other variables it had fallen behind on (`AUTH_TRUST_HOST`,
  `DISABLE_INTERNAL_SCHEDULER`, `AI_EGRESS_PROXY_URL`,
  `AI_EGRESS_PROXY_CA_CERT`, `BACKUP_LOCAL_PATH`). Before, the first-run setup
  gate was off on HTTPS compose deployments even with `SETUP_TOKEN` set.
  README's copy of `docker-compose.yml` is brought back in line too; it still
  had a guessable default `NTFY_TOPIC`.
- **`effect` → 3.22.0+** through an `@prisma/config` override
  (CVE-2026-121707, an inefficient regular expression), mirrored in the
  Docker migrate image. Prisma pins `effect` 3.20.0 for its config loader;
  it isn't used anywhere else.

- **`hono` → 4.13.16+** through its override (five advisories: CSRF,
  form validation, `mount()` and RegExpRouter middleware bypasses, and
  `css` helper escaping), mirrored in the Docker migrate image. Hono reaches
  Hearth only through the MCP SDK and Prisma's tooling; none of the affected
  helpers are used directly.

- **Dependency alerts cleared.** `glob` → 14.0.2+ and `minimatch` → 11.0.1+
  through overrides (an AbortSignal cancellation bypass and a globparts
  denial of service; both reach only build and lint tooling), mirrored in the
  Docker migrate image. Dependabot no longer proposes TypeScript 7, which has
  no JavaScript API yet for Next, typescript-eslint or the unit tests to use.

- **Passkeys: `@simplewebauthn` 9 → 14 (#376).** Server 14.1.0 and browser
  14.0.0 clear the last `npm audit` entries (GHSA-6hxq-p678-4hr2, which
  didn't affect Hearth: it registers passkeys with `attestationType:
  "none"`). Existing passkeys keep signing in with no migration; the stored
  format is unchanged. New passkeys are offered the same algorithms as
  before (EdDSA, ES256, RS256), now listed explicitly so every Node version
  advertises the same set. An npm `overrides` entry satisfies next-auth's
  optional peer on 9.x, which only its unused WebAuthn provider needs.
  Sign-in is also stricter: each challenge is used up by its first attempt,
  whether that attempt succeeds or not, and the assertion's credential and
  user handle must match the stored passkey. Registration accepts any of
  the user's unexpired challenges, so adding a passkey in two tabs works,
  and only known transports are stored.

### Fixed

- **Document rows on phones and tablets (#688).** When a Document list is
  narrow, a Document's type picker and action buttons now sit on their own line
  under the filename. Beside it they squeezed the filename to nothing and, on an
  iPhone, made the whole record page wider than the screen, which the installed
  home-screen app showed cut off. A long filename no longer makes the Documents
  page wider than a phone, and Recently deleted rows put Restore and Delete
  permanently under the entry's name on a phone.

- **A refused passkey says so.** Signing in with a passkey Hearth doesn't
  know (for example one removed in Settings) used to drop silently back to
  the sign-in page; it now shows "Passkey sign-in failed" (#376).

## [0.21.0] - 2026-11-12

### Added

- **Reminders in the phone app (#375, part 3b).** The iOS/Android app
  can't use Web Push, so "Notify this device" there becomes "Notify this
  phone": it schedules the household's Reminders for the next four months as
  notifications on the phone, worded like Web Push, and again each time the
  app opens. Tapping one opens its record. The sign-in page cancels them, as
  does the server saying the session has ended while the app stays open,
  and another member signing in turns them off. They're found by a tag as
  well as by the ids the app keeps, so ones the app's storage lost track of
  still go; if the app's storage can't remember they're on, "Notify this
  phone" says so instead of scheduling ones nothing would keep current.

- iOS release pipeline: `ios-testflight.yml` builds, signs and uploads the
  Capacitor shell to TestFlight on each pushed `v*` tag, setting the app
  version from the tag and a UTC-timestamp build number. Tags created by
  running `release.yml` from the Actions tab need a manual run, and the
  workflow doesn't gate releases yet. Setup and required secrets are in
  `docs/deployment/ios-testflight.md`.

- **Encrypted backup and restore for the standalone mobile app (#226).**
  Settings → Back up this phone exports an encrypted `.hearthbackup` file,
  protected by a password the user picks (at least 12 characters; PBKDF2-SHA256
  then AES-256-GCM, done on the device), and opens the share sheet to save it
  to Files, iCloud Drive, Google Drive or anywhere else (`@capacitor/share`).
  Before the backup is made, the new password is shown once, with a Copy
  button, so it can be saved in a password manager: a lost password cannot be
  reset. If sharing is cancelled or fails, "Try again" makes the backup with
  the same password; only a backup that was shared counts as the last backup.
  Restore decrypts and checks the whole backup before changing
  anything, then either replaces everything on the phone or merges (keeping
  records edited more recently on the phone, and the phone's copy when both
  are the same), in one database transaction,
  and reschedules device reminders. Document files are swapped in under a
  journal written before anything moves, so a failed or interrupted restore
  (the app killed, the phone dying) is rolled back or finished at the next
  launch and never leaves records and files out of step. Module and reminder
  settings travel with the backup. A backup from a newer app version is
  refused rather than half-restored. The dashboard asks for a backup until
  there is one less than 30 days old. Older unencrypted JSON backups still
  restore, and unencrypted backups an older version left on the phone are
  listed with a Delete button (never deleted automatically). The format is
  written a record at a time, so large document libraries no longer have to
  fit in memory at once.
- **Item filter rules (#380).** The record-filters module learns the merged
  Item record's rules ahead of the Items cutover: an Item is missing key
  details when it has neither serial nor barcode, or has a Warranty with no
  end date — an Item with no Warranty is not missing anything on that
  account, and Archived or deleted Items are never missing anything
  (GLOSSARY.md). No-Document and Important rules come with it. The staged
  Item table gains the Archived column Property and Vehicle already have
  (#355); the archive flow itself arrives with the Items screens.

- **Reach a notification's button from the keyboard (#631).** Alt+T
  (Option+T on a Mac) moves focus to the newest notification's action, such
  as Undo after a delete, or to its Dismiss button, so keyboard and switch
  users can reach it before it times out without tabbing through the page.
  The notification stays open while it has focus, Escape closes it, and focus
  goes back to where it was. Notifications with an action tell screen-reader
  users about the shortcut, and Help lists it under "Are there keyboard
  shortcuts?". The phone app's own notifications don't have it yet.

- **Onboarding has an ending (#617).** Once every getting-started step is
  done, the dashboard's checklist shows a short "You're set up" note with a
  Dismiss button instead of a list of struck-through steps.

- **Stop an Assistant reply (#611).** While a reply is streaming, a Stop
  button takes Send's place in the Assistant's composer. Stopping, closing
  the side panel, starting a new chat or leaving the Assistant page ends the
  reply with no error: the text already shown stays, marked "(stopped)", and
  is saved that way so it shows when the conversation is reopened (a reply
  stopped before any text arrived saves nothing). The server aborts the
  provider request in flight and makes no further provider calls or tool
  rounds for it, so a stopped reply stops using the household's provider key.
  A message sent straight after Stop waits briefly for the stopped reply to
  finish saving, and the conversation's history is replayed to the provider
  with every tool call paired with its result. A reply that fails partway
  now shows an error instead of ending as if it had finished.
- **Turn on reminders (#375, part 3).** The dashboard's "Reminders aren't
  configured" item and the onboarding checklist now open one screen,
  available to every member, that lists the ways to get Reminders in order
  of effort: notify this device (one tap, no account), email, then ntfy.
  Each has its own Test button, and the household's reminder delivery
  health is at the bottom. Email and ntfy still need an admin's server
  settings, which stay in Settings → Reminders & channels; the screen links
  there for admins.
- **The AI assistant is now opt-in, with its own on/off switch.** First-run
  setup has a new "AI assistant (optional)" box; ticking it turns the
  assistant on and finishes setup on Settings → AI & privacy to choose a
  provider. Left unticked, it stays off. Admins can turn it on or off at any
  time beside the AI Assistant provider settings, which are kept while it's
  off. While it's off the Assistant page 404s, it leaves the navigation,
  `/api/chat` refuses before anything reaches a provider, and the server
  refuses the Assistant's other actions too: confirming a proposed contract or
  warranty card that was left open, and deleting a conversation. Households that had
  already saved an assistant provider are switched on by the migration, so
  nothing changes for them.
- **Assistant side panel.** With the assistant on, wide windows (1280px and
  up) get a slim rail on the right of every page; it opens the assistant as
  a docked panel beside whatever you're looking at, the same chat as the
  Assistant page (streaming, your private chat history, confirm-before-write
  cards). The conversation stays put as you move between pages, and each
  browser remembers whether the panel is open. Opening or closing it moves
  keyboard focus into the panel or back to the rail, chat errors are
  announced to screen readers (on the Assistant page too), and a different
  account signing in on the same browser starts with a fresh panel. Phones
  and narrower windows keep using the Assistant page.

- **Search finds Documents of every record type by their contents (#398).**
  Documents on Service records, Maintenance records, Trip segments, Rental
  statements and Trades now get their text extracted in the background
  (pdftotext, then OCR; PDFs and images only), like Contract documents and
  Warranty invoices already did, so Search can find a receipt by a word
  inside it. Inventory item documents are still found by filename. These
  hits name the record they're attached to, with its date ("Logbook service
  · 12 Mar 2024 · Corolla"), and say when only the contents matched;
  Documents of every kind are now ranked together, best match first, and
  Documents that can't show (a turned-off module, a list filter) no longer
  take up room in the results. Documents filed before this release are
  worked through by a new `DOCUMENT_TEXT_BACKFILL` job, 25 at a time, at
  startup and then hourly until none are left. Background jobs now have a
  priority: the backfill runs below everything else, so a Reminder check or
  backup waits at most for the one extraction already running, and
  `POST /api/cron` only runs normal-priority jobs. Without the extraction
  tools a Document is retried once they're installed; one that keeps
  failing ends `FAILED` with the error in the job's `lastError`; one left
  `PENDING` with nothing queued is picked up again. Server-only; the
  standalone shell reads text on the phone instead (see *Scan and read
  documents on the phone*). Rolling back: README → Searching
  inside documents.
- **Manage your push devices (#375, part 2).** Settings → My account lists
  your other devices with push on, each with when it last got a Reminder
  (or why its last push failed) and a Remove button for a lost or old one;
  a removed device stays removed even if it's still signed in. Signing out
  removes that browser's push subscription, and so does reaching the
  sign-in page after a session ends any other way (password change,
  expiry), so the next person to use it doesn't get your Reminders. If the
  sign-in page can't reach the server to confirm the session is over, it
  keeps trying while it's open. Whatever happens there, a browser only shows
  a Reminder's content while it last saw the member it's for signed in
  there; otherwise it shows a plain "Open Hearth to see it" notice, and
  drops its subscription once it's clear the session is over (signed out,
  someone else signed in, or the session ran out over a week ago).
  Changing or resetting your password turns push off on all your devices,
  though a push already queued at the push service can still arrive.
  Members only ever see and remove their own devices, and Settings gets
  only a hash of each device's push endpoint. Email stays a per-account
  choice and ntfy stays household-wide.
- **Web Push reminders (#375, part 1).** Settings → My account has a
  "Notify this device" button: Reminders then arrive as notifications on
  that browser, with no SMTP, ntfy or other account. Push is a fourth
  Reminder channel with the same date-keyed sent log; tapping a
  notification opens the record. VAPID keys are generated on first use and
  kept in app settings (private key encrypted with `ENCRYPTION_KEY` when
  that's set); `VAPID_SUBJECT` optionally sets the contact push services
  see, otherwise `APP_URL` when it's https, otherwise the first admin's
  email. A device the push service reports gone, or that has failed for 30
  days, is dropped, and Reminder delivery health
  shows how many devices have push on and how many are failing. Per-user
  channel preferences and the guided setup screen follow in later parts.
  Server-only for now; the iOS and Android shell is unchanged. Push goes to
  every member's devices, read-only members included, like ntfy. Rolling
  back below this release needs the `PUSH` rows deleted from
  `notification_logs` first (README → Notifications).
- **Scan and read documents on the phone (standalone mode).** A *Scan with
  camera* button now sits beside every document upload in the iOS and
  Android apps. It opens the system document camera (VisionKit on iOS, the
  ML Kit Document Scanner on Android), saves the pages as one PDF, and reads
  the text on the device (Apple Vision, or ML Kit text recognition). On a new
  Contract or Warranty, the server's regex field rules, ported into the shell,
  fill in empty fields such as provider, policy number, dates and cost, and
  tick *Needs review* so reminders wait until someone checks them. Uploaded
  photos and PDFs also get their text read on import, and older documents get
  a *Read text* button, so Search finds documents by their contents. Nothing
  leaves the phone. The Android scanner needs Google Play services; without
  it, the file picker still works. Amounts are read the same way as on the
  server, including £, €, ¥, R and European-style numbers (#613). Shell
  parity: new local native plugin `HearthScan` (`HearthScanPlugin.swift`,
  `HearthScanPlugin.java`).
- **Assistant confirmation card helps spot a steered proposal (#530, part
  2).** An update now shows each field's current value under the proposed
  one. Free-text fields are shown in full and shaded as the Assistant's
  wording. A field is flagged when it adds a link or email address that
  isn't already on the record, runs over 500 characters, or reads like
  instructions to an AI, and the card says how many fields need a closer
  look. Flags are only warnings: Confirm still saves. Server-only; the
  shell's local assistant makes no proposals.
- **Prompt-injection regression tests and model (#530, part 1).** New unit
  tests feed injection text through every document extractor (with Ollama
  and the BYOK provider stubbed to obey it) and through the Assistant's
  tools and confirm actions, and check that only short, known fields come
  back and nothing is written without a confirm. Ollama extraction prompts
  are now built by one helper, `untrustedTextPrompt`, so none can ship
  without the untrusted-content notice. `docs/security/prompt-injection.md`
  lists which defences are enforced and which are only advisory.
  Server-only; the iOS and Android shell has no AI extraction or chat.
- **Household currency (#453).** Settings → Household has a Household
  currency next to the timezone; members see it read-only. MCP's
  `spend_summary` converts to it when no `currency` is given, instead of the
  first admin's preferred currency, and a new member starts with it as their
  own preferred currency. Until an admin sets it, it falls back to the first
  admin's preferred currency, then AUD. Server-only; the iOS and Android
  shell is unchanged.
- **Default Reminder thresholds in the standalone app (#536).** The
  standalone mobile shell's Reminders view has a "Default reminder
  thresholds" setting, stored on the device, the counterpart of the web's
  household default. It is checked with the web setting's rule and message
  (whole days, comma-separated), saved deduplicated and largest first, and
  left blank it resets to 30,14,7,1. Records with no thresholds of their own
  use it for Due soon, Needs attention, Upcoming and device reminders, and
  saving it reschedules the device reminders. A Contract, Warranty or Vehicle
  saved with the thresholds field blank now stores none of its own (it used
  to store 30,14,7,1), so it follows the default; records that already have
  thresholds keep them. Connected mode is unchanged.
- **Demo seed data (#553).** `scripts/demo/seed.ts` seeds a fictional
  household (every module, about 60 records, dates relative to today) through
  the app's own record commands, for the public demo instance. It refuses a
  database that already has users. Run it with `npx tsx scripts/demo/seed-cli.ts`
  against a scratch database.
- **Public demo deploy (#553).** `docker/demo/` builds a demo image from a
  release with the seed baked in, plus Fly.io (Johannesburg) and Render (free,
  Frankfurt) configs. The new "Demo deploy" workflow rebuilds and redeploys it
  nightly and after each release, which is also the reset. Setup:
  `docs/deployment/demo.md`. The public image is unchanged.
- **Upload page: one scan, bulk edits and a Quick check screen (#358).**
  Each file is scanned once; the page pre-selects Contract, Warranty or
  Inventory item from what the scan found, and switching type reuses that
  scan instead of scanning again (only the pre-selected type escalates to
  local or cloud AI). With several files queued, "Apply to selected" sets
  File as, Contract category or Linked to on every ticked file at once.
  "Save all" reports once, and when any record was saved with auto-filled
  details still to check, it opens the new Quick check screen (`/review`),
  which lists them all with their fields editable in place and one
  "Confirm all". On the dashboard, several such records share one Needs
  attention row that links there. Server-only; the iOS and Android shell is
  unchanged.

- **Share a Document (#374).** Every Document row (on each record's page and
  in Documents) has Share beside Preview, and the preview gains Share and
  Download. Where the browser can share files (phones, some desktops) the
  file itself goes to the share sheet. Elsewhere Share makes a link that
  opens the Document without signing in for 24 hours, and copies it; the
  toast offers Revoke. Links are recorded in the Security log, listed there
  under Shared links for an admin to revoke, stop working as soon as the
  Document or its record goes to Trash, and are cleared a day after they
  expire. Read-only members can share the file but can't make links. Only
  a hash of each link's token is stored.
- **Snooze for Needs attention (#354).** A Due Contract, Warranty or Vehicle
  has a Snooze button on its Needs attention row and its detail banner: 1
  week, 30 days, or until a chosen date. While Snoozed it leaves Needs
  attention and its Reminders pause; Upcoming still lists it, greyed and
  marked "Snoozed until …"; the detail page says who Snoozed it and until
  when, with Unsnooze. A Snooze is tied to the dates it was set against, so
  renewing the record or changing one of those dates ends it, and it ends by
  itself on its day (anything crossed meanwhile goes out as one catch-up
  Reminder). Read-only members can't Snooze. The standalone mobile shell
  doesn't have Snooze yet.
- **Import records over MCP, with approval (#529).** Tokens listed in the
  new `MCP_IMPORT_LABELS` get `propose_import_contract`,
  `propose_import_product` and (with Inventory on)
  `propose_import_inventory_item`. A proposal is validated against the
  form's own schema and queued; it becomes a record only when a household
  member approves it in the new Documents → Imports tab, which shows every
  field, the proposing token and likely duplicates (of existing records or of other pending
  proposals; bulk approval skips look-alikes), with single and bulk
  approve/reject. Proposals never carry record links or documents, are
  capped at 100 per token per hour and 200 pending, and READONLY members
  can see the queue but can't approve or reject. Server-only; the iOS and
  Android shell is unchanged.
- **arm64 Docker image (#478).** `jaysbeekay/hearth` is now published for
  `linux/arm64` as well as `linux/amd64`, under the same tags, so it runs on
  a Raspberry Pi 4/5 (64-bit OS), Apple-silicon Macs and ARM servers.
  `docker pull` picks the right one automatically. Each architecture is
  built, size-checked and smoke-tested on a native runner before either is
  published, on every Docker-related PR as well as at release, and both
  carry an SBOM and build provenance.
  Docker Scout scans both images too (#545), each with its own results in
  the Security tab, under the same `scout` check.

### Security

- **Standalone mobile backups are no longer written in plain text to a
  shared folder (#226).** The old export wrote every record and document,
  unencrypted, to the Documents folder, which on Android is the public
  Documents folder other apps can read. Backups are now encrypted and are
  built in the app's private cache. The cache copy is deleted once the backup
  is shared, cancelled or fails part-way; on Android, where the app it was
  shared to may still be reading it, it is deleted at the next launch or
  export an hour or more later. The backup password is masked when the app
  goes to the background, and a copied password is cleared from the
  clipboard after a minute, but only if the clipboard still holds it, so
  something copied in another app since is left alone. On iOS the copied
  password also never syncs to other devices through Universal Clipboard.
  Backup files restored from outside the app are
  validated, so a crafted file can't write outside the app's document folder.

- **Docker Scout exception for musl CVE-2026-107891.** The fix (musl
  1.2.6-r6) is only in Alpine edge, so no rebuild on the v3.24 base can
  clear it. `.github/scout/` holds an OpenVEX file that lets the scan pass
  until Alpine v3.24 ships the fix; delete it then. The finding still
  reaches the Security tab.
- **zlib 1.4 from Alpine edge (CVE-2026-4738, critical).** The fixed zlib
  isn't in Alpine v3.24 yet, so the image pulls just that package from
  edge, as it already does for giflib. Drop it once v3.24 ships 1.4.
- **MCP server hardening.** `/api/mcp` now compares bearer tokens in
  constant time, throttles wrong tokens per client address (10 per 15
  minutes, recorded in Settings → Security as "MCP request with a wrong
  token" and "MCP requests throttled", at most 30 rows per 15 minutes so a
  flood can't bury the log), and caps each valid token at 300
  requests per 5 minutes. A new optional `MCP_TOKENS` variable takes
  `label:token` pairs so each client gets its own revocable token, and the
  server log names the label on every tool call. Every tool now carries the
  MCP `readOnlyHint` annotation, the server's instructions tell agents to
  treat free-text fields as data rather than instructions, and a unit test
  pins the exact read-only tool list. The README's MCP section now covers
  HTTPS; setup for Claude Code, Claude Desktop, the OpenAI Codex CLI and Open
  WebUI (and why ChatGPT connectors can't connect yet); and the `Accept` header for
  hand-rolled clients. Server-only; the iOS and Android shell is unchanged.
- **nginx overwrites `X-Forwarded-For`.** The HTTPS compose file's nginx
  used to append to a client-supplied `X-Forwarded-For`, and Hearth's rate
  limits (sign-in, password reset, MCP tokens) key on the header's first
  entry, so a client could pick its own throttle bucket. nginx now sets it
  to the real client address, as does the mTLS example config.

### Changed

- **Removed two unused dependencies.** `react-hook-form` and
  `@hookform/resolvers` were in `dependencies`, but nothing imported them.
  Forms submit to server actions, which validate with Zod. No behaviour
  change. This replaces
  dependabot's resolvers 5→7 bump (#569).

- **One primary button per phone screen (#630).** The phone app now follows
  the web app's Buttons rule: a screen has at most one filled primary button.
  The one kept is "Confirm details" on a Contract or Warranty that needs
  review, Add on a record list, Upload document on Documents and Import,
  Enable reminders on Reminders, Save profile on Settings, and Save or Renew
  on a form; other detail screens, the dashboard, Search, Assistant, Help and
  Recently deleted have none. Edit, Renew, Archive, Attach document, the
  child-record Add buttons, document actions, the dashboard's Quick add,
  Switch mode and the other Settings actions are secondary (outlined), and the
  review banner no longer repeats Edit. Delete is a secondary button with
  danger text instead of a tinted one. Secondary buttons on a tinted inbox card
  sit on the surface colour so their border keeps 3:1 contrast, disabled
  buttons are dimmed to 50%, and the status toast's Undo and the inline Copy
  button are quiet, as on the web.

- **"Item", not "Inventory item", everywhere you read it (#637).** The
  Upload page's "File as" options and its "Detected as an item" note, the
  Inbox review type picker, MCP import review, Trash, the Warranty page's
  linked-item line, the Warranties list's Items section, the Item page title,
  Help, the MCP tool titles and "Item not found" errors now use the
  glossary's word. The phone app's matching labels changed too. A unit test
  now fails if "Inventory item" comes back in user-facing copy.

- **Upload rows say whether their type was detected (#604).** Each queued
  file on Upload documents now has a visible "File as" label beside its type
  picker, and a note under the file name: "Detected as a contract" (or a
  warranty, or an inventory item) when the scan guessed the type, or
  "Couldn't tell what this is. Pick a type." when it fell back to Contract.
  The note goes once you pick a type, on the row or through "Apply to
  selected". Scanning, extraction and saving are unchanged.

- **Screen readers read a field's hint with the field, and say "Error:"
  before a form error message (#615).** A form field's hint (the small text
  under it) is now linked to its control through `aria-describedby`, after
  the field's error when there is one, so both are read when the field takes
  focus. The hint, a #406 field error and the auto-fill note each add and
  remove only their own id, rather than restoring an earlier copy of the
  attribute. Form error messages start with a visually hidden "Error:".
  Nothing changes on screen.

- **Motion respects your settings, and previews are described (#617).**
  With the system's reduce motion setting on, the Assistant chat jumps to the
  newest message instead of scrolling smoothly, its typing caret stops
  pulsing, and swipe-to-delete rows move without animating. A previewed
  image's alt text now names the Document type and the record it belongs to
  ("Preview of invoice for Home insurance") rather than its filename; an
  Inbox file names no record.
- **The phone app looks like the web app (#616).** The standalone/connected
  shell drops its own violet, beige and navy palette for the web app's
  colour tokens, value for value in light and dark, with its tints derived
  from them; `scripts/check-contrast.mjs` now checks the shell's tokens too,
  and a unit test keeps them equal to `globals.css` and the shell free of the
  old palette. The in-app icon (`icon.svg`) and Android theme colours
  (`colors.xml`) take the web accent; the launcher/store icon is still violet
  pending a design decision (#629). Controls, cards and
  badges take the web app's 8px corners, control edges use
  `--border-control` (3:1), and cards lose their shadows. The current bottom
  nav entry gets the web app's bar along its top edge and
  `aria-current="page"` (`"true"` under a detail or form screen), the
  current record-type tab a bar and `aria-current="true"`, and a pressed
  filter chip a check mark and `aria-pressed`, so none rely on colour alone.
  Tabs, chips, the dashboard's text buttons, checkbox rows and Version
  history are now at least 44px tall, the Copy button and inline hint links
  get a 44px hit area, and the Copy button's text is 12px. Keyboard focus
  now shows the web app's 2px accent `:focus-visible` outline throughout
  the shell.
- **Disabled controls all dim to the same 50% (#620, #558).** Disabled
  buttons and fields were 60% from the shared classes, but 13 buttons added
  their own 50%, the locked admin-only settings rows and the sign-in email
  field (while a two-factor code is asked for) used 60%, and the always-on
  Documents box on first-run setup used 70%. All of them are now 50%, set
  once in `src/lib/ui.ts`; components no longer set their own opacity, and
  `tests/unit/ui-rules.test.ts` keeps it that way. Actions that need a
  connection are 40% while offline. The "Add" buttons on list pages and the
  Inventory "Add item" link had been showing at 50% offline, because their
  disabled state outranked the 40%, and an offline Document link that isn't
  saved on the device was 50%; all of them are now 40%.

- **Section headings stand out from body text, and long text reads more
  easily (#558).** Section headings were 16px at weight 500 over 14px body
  text at 400, too small a step to scan by. They are now weight 600 through
  a new `sectionHeadingClass`; the #411 rules in `src/lib/ui.ts` now allow
  600 for section headings only, and `tests/unit/ui-rules.test.ts` keeps it
  there. Notes on record pages and Help answers now use 24px lines and stop
  at about 65 characters wide (`proseClass`), and banners use 24px lines
  (their icons move down 2px to stay centred on the first line). Weight 600
  needs a semibold face; on Linux system fonts it renders as bold.

- **The Contracts page says what it holds.** A line under the heading reads
  "Insurance policies, plans, leases, loans and subscriptions", so it's clear
  an insurance policy belongs under Contracts. The name itself stays
  Contracts (`GLOSSARY.md`, #362).

- **The sidebar's bottom-left corner is now an account menu.** Your
  initials and name open a popover with your name and email, the running
  version ("v0.20.1 (d5d643f)"), Settings, the Changelog, Feedback (the
  GitHub new-issue page Help already links to) and Sign out; Help is the
  "?" beside it. The sidebar now stays put while the page scrolls, so the
  menu is always in the corner. The phone More sheet shows the same avatar
  and version. The version is `package.json`'s; the commit comes from git
  at build time, or from the new optional `GIT_SHA` Docker build arg, which
  the publish workflow sets. On Settings and Help, the avatar, the Help icon
  and the menu's Settings row are marked by a bar as well as colour.

- **Auto-fill confirmations moved from record pages to the Security log.**
  Contract and Warranty pages no longer say "Auto-filled details confirmed
  {date}". Instead, each confirmation is an admin-only Security log entry
  (Settings > Household > Security log) naming who confirmed which record and
  the fields the scan had filled. Only a confirmation that reviewed auto-filled
  fields is logged, and confirmations get their own 100-entry window on the
  page, so they can't push sign-in and role events out of view. Confirmations
  saved before this release are copied into the log on upgrade, naming the
  confirmer only when one person reviewed every field at the confirmation
  time. Logging is best-effort: the entry is written after the confirmation
  is saved, and if that write fails the confirmation still succeeds and the
  entry is missing from the log. Needs review works as before.

- **My account looks like Household settings, and each row opens in place.**
  Both screens are now one list of rows, each with an icon, a name and a
  one-line status ("Email on · 1 device", "DD/MM/YYYY · AUD · Household
  timezone"). Clicking a row on My account (Profile, Notifications,
  Preferences, Password, Two-factor authentication, Calendar feed,
  Downloaded documents) drops it down to edit right there. Passkeys and the
  household sections still open their own page. Household timezone and
  currency are rows too. A link like `/settings#preferences` or
  `/settings/household#timezone` opens that row, as does a link to a field
  inside it. A row opens itself when the browser flags a field in it or a
  save comes back with an error for it, so a closed row never hides why a
  save failed. One Save changes covers each screen.
  The personal fields now read "My default currency" and "My timezone", next
  to a line naming the household timezone and currency that reminders and
  totals use.

- **My account and Household settings are now two separate screens.**
  The single Settings entry with two tabs is replaced by two entries, in
  the sidebar's account menu and in the phone's More sheet: **My account** (`/settings`,
  only your own sign-in, notifications and preferences) and **Household
  settings** (`/settings/household`, shared by everyone, with admin-only
  sections greyed out for members). Each screen links to the other, and only
  the one you're on is marked current. Paths in Help and in confirmation
  messages now read "Household settings → Recently deleted" and
  "My account → Passkeys". The URLs are unchanged. Web only; the phone app's
  standalone mode has its own settings screen.

- **Search shows one result per Document, not one per version.** A
  re-uploaded file and the version it replaced usually match the same words,
  and used to show as two identical rows. Search now shows the latest
  version, the way the record's page does (walking past versions in Trash).
  When only an older version matches, it's shown, with "Older version" at
  the start of its subtitle.

- **A form's validation error shows under the field it's about (#406).**
  When saving fails on one field (an end date before the start date, a
  missing title, a bad amount), the message now appears under that field,
  the field's border turns red and it takes focus, instead of the message
  sitting in a banner at the foot of the form. Errors that aren't about one
  field still use the banner, as do the sign-in, password and settings
  forms whose inputs aren't in a `Field`. The holding, trade and portfolio
  forms now use `Field` like the other record forms. Form actions build
  their Zod error through one helper, `issueState`, which also names the
  field; the Assistant's tool results are unchanged. Server-only; the
  shell's forms are unchanged.
- **"Add tenancy", not "New tenancy" (#406).** The rental page's button
  and the add-tenancy page heading use the same verb as every other add.
- **Joining the household (#372).** Accepting an invitation signs the new
  member straight in and lands them on Upcoming, with a one-time welcome that
  says everything is shared with the household and what their role lets
  them do. Finishing a password reset doesn't sign in: it sends the person
  to the login page to sign in with the new password. On phones, Upcoming
  takes Documents' place in the bottom bar; Documents and its Inbox count
  move into More, and the More tab shows the count too.
- **Saving a scanned record confirms it (#359).** After a scan fills in a
  Contract or Warranty form, pressing Save is the review: the record saves
  confirmed, with Reminders live. The "I've checked the highlighted fields"
  checkbox is gone. A note above Save names the fields the scan filled, and
  "Save for later review" keeps the old path (Needs review, Reminders held,
  and the per-field review panel). On Upload and in the Inbox, a row you
  changed, or one the scan read confidently (two or more fields), saves
  confirmed. Only an untouched row with a weak scan still waits for review.

- **Standalone app reads Due the same way as the web (#386).** The iOS and
  Android shell now has a hand-ported copy of the Due policy
  (`dueEntries` in `ios-shell/www/app.js`) and uses it for Needs attention,
  the record-list badges, Upcoming and local Reminders, with the device's
  day as today. So a Contract's notice deadline is Due and reminds while
  it's ahead, an auto-renewing Contract's end date never reminds, a Lapsed
  Warranty or Ended fixed-term Contract leaves Needs attention, an
  auto-renewing Contract past its end needs a new end date, the due-soon
  window is each record's largest Reminder threshold rather than a fixed
  30 days, and only a rented Property's current Tenancy has a Due lease end.
  The standalone suite runs the shared `tests/fixtures/due-policy-cases.json`
  against the port, so a rule changed on one side only fails a test.
- **A Contract that Covers a Tenancy (#457).** When a Tenancy's linked
  Contract ends on the lease end (and isn't Cancelled, in Trash or awaiting
  review), the lease end has no Due row or Reminders of its own: the
  Contract's stand in, on the web and in the standalone app. The Property
  page says the lease Reminders come from that Contract. Once a fixed-term
  Covering Contract has ended, the lease's "set the new lease end" row
  comes back.
- **One set of shared UI rules (#411).** The app now draws from one type
  scale (24/20/16/14/12px at two weights, sentence case), one radius
  (`rounded-lg`, with `rounded-full` only for dots), 1px borders, no card
  shadows and a single overlay shadow for dialogs and menus. Cards, pills,
  banners and page widths come from `Card`, `Pill`, `Banner` and
  `PageShell` (`src/components/ui/`), and every class string they use lives
  in `src/lib/ui.ts`. Buttons are primary, secondary, quiet or danger at
  one 36px size with a 44px hit area; each page has at most one primary
  button (row actions, settings saves and detail-page actions are
  secondary), filter chips look like secondary buttons rather than status
  pills, and inputs and selects share one 36px style. Icons are 16px in
  content and 20px in navigation, and decorative icons (the 32px glyphs on
  sign-in and error pages, the chat avatars, the per-row icons in the
  Needs attention queue) are gone. Dashed borders are kept only for file
  drop zones, and hover motion is colour-only. A unit test
  (`tests/unit/ui-rules.test.ts`) and an e2e check
  (`e2e/specs/51-ui-rules.spec.ts`) hold these rules in place. The iOS and
  Android shell keeps its own styles and is unchanged.
- Links inside running text are now underlined, so they no longer rely on
  colour alone, and the contract list's filter selects and each member's role
  select have accessible names (#411 review).
- Button labels too long for their row now wrap onto a second line instead
  of running off-screen, text inputs show a focus ring again, the property
  valuation form's fields are labelled, and the contract status action's
  accessible name matches its visible text (#411 review).
- **Consistency pass (#406).** Every add, edit and renew form now has Cancel
  beside Save, going back to the same place as the page's back link. A form
  error is shown once (scrolled into view and announced to screen readers),
  instead of also popping up as a toast; an error about one field now sits
  under that field (see the entry above).
  An empty Contracts, Warranties, Vehicles, Properties or Travel list shows
  just its sentence and Add button, without Export, search or filter chips;
  an empty Contracts or Warranties list also says how many are in Recently
  deleted, with a link there.
  Import and Inbox review fields use the shared 36px input style, the
  Inventory form sits in a card with sentence-case labels, portfolios are
  added with "Add portfolio" everywhere, and a holding's Delete moved into
  its ⋮ menu. The iOS and Android shell is unchanged.
- **Plainer record pages (#405).** Each Trip segment, Service record,
  Maintenance record, Rental statement and Trade now has one quiet "Add
  document" button instead of its own drop zone, Document type select and
  Upload button. The file uploads as soon as it's picked, and its type is
  set afterwards from a select on its row in the Document list (every kind
  except Warranties, whose type is still chosen at upload because it picks
  the hero photo). Deleting an entry, a valuation or a portfolio moved from
  a red button into the row's ⋮ menu. Empty fields are hidden on detail
  pages instead of showing a dash, and a Contract's or Warranty's header
  badge is hidden while the status banner below says the same thing. The
  iOS and Android shell is unchanged.
- **Settings is two tabs: My account and Household (#363).** My account
  holds only your own things: profile, reminders by email, preferences,
  passkeys and two-factor, password, calendar feed and downloaded documents.
  Household lists everything shared: Members, Modules, Reminders & channels,
  AI & privacy, Document ingestion, Integrations, Backups, Security log and
  Recently deleted, each with a one-line status, plus the household
  timezone. Members see the whole list with the admin-only sections greyed
  out, and can open Recently deleted. The long "System settings" page is
  split into those sections; Reminders & channels opens with Reminder
  delivery health, and webhooks now sit under Integrations with barcode and
  flight lookups. `/settings/app` and `/settings/webhooks` redirect, and
  every other Settings URL is unchanged. Reminder and backup schedules are
  picked as "Daily at 08:00" or "Weekly on Monday at 03:30", with an
  "Advanced (cron)" choice for anything else; the cron string is checked
  before it's saved, and the old "restart the server" note is gone since the
  scheduler re-reads it every minute. Settings pages have one sticky "Save
  changes" bar that saves each section you edited, instead of a Save button
  per form; a section only counts as saved once its save succeeds, is locked
  while it saves, and keeps what you typed if the server can't be reached
  (instead of the error page). One-off
  actions (change password, add a webhook, test connection) keep their own
  buttons.
  The iOS and Android shell is unchanged.
- **Reminder presets and a one-line Reminder card (#360).** Contract,
  Warranty, Vehicle and Tenancy forms pick Reminder thresholds from presets
  ("Default · 30/14/7/1", "1 week before", "1 day before", "Custom…")
  instead of a free-text field, and a hint always says which days apply and
  when the record shows in Needs attention. Stored values are unchanged:
  Default saves blank (the household default), and any other list opens as
  Custom. Vehicle thresholds are now validated like the others. The Reminder
  health card is one line per date ("Next reminder 20 Sep by email ·
  thresholds 30/14/7/1"), says once when no delivery channel is set up, and
  opens to the full read-out and "Send test reminder" on click. A Vehicle
  shows one card for its registration, insurance and service dates. The iOS
  and Android shell is unchanged.
- **One filter row on Contracts and Warranties (#365).** The Filter button is
  gone (search still submits as you type or on Enter, and the selects on
  change). Each filter chip carries the number of records it would show
  ("Due soon · 2"), counted with the current search, category, status and
  other chips kept, with zero counts muted, replacing the separate row of summary counts
  and its "added this week" figure. On a phone the search box sits beside a
  "Filters" button that opens a bottom sheet (the category and status
  selects and the chips on Contracts, the chips on Warranties), so the
  first record is on the first screen. Links
  from the dashboard still pre-select the right chip. The iOS and Android
  shell is unchanged.
- **Spending lists the manual renewals coming up.** Under the tiles, a
  folded line reads "+ $X from N contracts ending within 12 months (renew
  manually)": what those contracts would cost for the rest of the year if
  renewed on the same terms, which "Next 12 months" leaves out until you
  renew. Open it for each contract and its end date, linked to the
  contract. The iOS and Android shell is unchanged.
- **Spending leads with what's useful (#367).** The "Tax-deductible / mo"
  tile is hidden when nothing is tax-deductible. Contracts with a cost but
  no billing frequency, which the dashboard and Spending both leave out of
  the monthly figure, are now flagged here too, with a link to fill them
  in. The category breakdown comes first; the timeline is folded under
  "Recurring cost over time" and says so plainly when nothing changed
  instead of drawing identical bars. "Annual projection" (monthly × 12) is
  now "Next 12 months": a fixed-term or manually renewed contract counts
  only up to its end date, and one that hasn't started counts from its
  start date. The iOS and Android shell is unchanged.
- **Search opens on something useful, and Documents stops overloading
  "type" (#366).** Before you type, Search shows the last five records you
  opened in this browser (only their kind and id are kept locally; titles come from
  the server, so a deleted record drops out) and the first three Due rows
  from Needs attention. Its chips are down to Due soon, Needs review and
  Important; No document and Missing key details stay on the list pages'
  filter rows, and `/api/search` still takes every filter. On Documents,
  the area chips are labelled "Belongs to" (with "All" instead of "All
  types"), the table has separate "Document type" and "Belongs to" columns
  with one pill each, and each mobile card labels both. The iOS and Android
  shell is unchanged.
- **Shorter Contract, Warranty and Vehicle forms (#361).** Only the fields
  that drive Reminders and Spend show up front. The rest sit in a "More
  details" section, and the thresholds sit in a "Reminders" section. A
  section opens by itself when it already holds a value, when a document
  scan fills a field inside it, or when the browser flags a field inside it.
  A Contract's Category now starts on "Choose a category" and has to be
  picked; a scan suggests one from the provider and title. Entering a cost
  sets the billing frequency to Monthly until you choose another. The
  Warranty photo upload moves into More details. Preferences explains that
  date pickers follow the browser's language. The Property form was already
  short and is unchanged, and so is the iOS and Android shell.

- **Standalone Upcoming no longer marks a Trip date overdue (#476).** Trip
  dates and past events leave Upcoming, as on the web: it starts from today,
  and anything Overdue is in Needs attention instead. Only a Contract,
  Warranty or Vehicle date is ever Due soon; a Trip segment is a plain
  neutral date, listed from today while any of it is still ahead. The web
  lists Trip segments rather than the Trip itself, and so does the shell now.
  The due-soon window and Contract rule differences (#386) are tracked there.

### Fixed

- **Deleting a row with the keyboard no longer loses your place (#646).**
  Deleting a row (a trip segment, trade, rental statement, tenancy,
  valuation, Service or Maintenance record, Document, webhook, contract and
  the like) took the focused button away with the row, so focus fell back to
  the start of the page. Focus now moves to the next row's More actions
  button, or the previous row's when it was the last, or the list's Add
  button or heading once the list is empty, after the row has actually gone.
  Restoring from Recently deleted moves focus to the next entry's name, and
  restoring an Archived Vehicle or Property from its notice keeps focus on
  the page. Cancelling, and confirms that don't remove the row, still return
  focus to where it was; Alt+T then Undo still works, coming back to the new
  spot; and once you click or type elsewhere, focus stays where you put it.

- **A click that lands before a page has loaded is no longer lost (#609).**
  Clicking a form's button before the page finished loading sent the form
  without the app's script, which the server refused, so the click did
  nothing useful; on the calendar feed it meant the new feed URL was never
  shown. Form buttons now stay disabled for that moment and work on the first
  click once the page is ready. With JavaScript turned off, a notice says the
  app needs it.

- **Control edges stay visible inside warning and danger banners (#640).**
  Inputs, secondary buttons and chips sitting on a warning or danger tint had
  a border of about 2.65–3.08:1 against it, below the 3:1 WCAG 1.4.11 minimum.
  The control border colour is slightly darker in light mode and slightly
  lighter in dark mode, in the web app and the phone app, and the contrast
  check now covers controls on those tints.

- **Going Back to the sign-in page no longer signs out your other tabs
  (#576).** After a password sign-in the sign-in page stays in history, and
  going Back to it while still signed in cleared this browser's offline
  data and reloaded every other open tab as if you'd signed out. It now
  asks the server first and leaves everything alone while you're signed in.
  After Sign out, an expired session, or when the server can't be reached,
  it clears as before.

- **Scans read amounts in £, €, ¥ and R, and European-style numbers (#613).**
  Document text extraction only picked up an amount after `$` or AUD/USD/NZD/
  GBP/EUR, and read `$1.234,56` as 1.23. One shared amount reader now handles
  `$`, `£`, `€`, `¥`, `R` and the codes AUD, USD, NZD, GBP, EUR, JPY and ZAR,
  with comma, dot or space thousands separators and a dot or comma decimal
  (`€1.234,56`, `R 1 234,56` → 1234.56); yen amounts have no decimals. Cost
  and price fields, lease rent and bond, and rental statement amounts all use
  it. An "R" amount is only used when there's no other amount on the line,
  and never for a reference like "R2D2" / "R2 D2" or a number starting with
  0, so "Unit R2 total $500" reads as 500. Plain-space grouping needs a
  decimal part or the end of the line ("$50 100 items" reads as 50), and a
  malformed grouping like "$1.234.56" is skipped rather than cut short.

- **Toasts wait while you're using them (#618).** A toast, such as "Moved to
  Recently deleted · Undo", no longer closes while the pointer is over it or
  keyboard focus is inside it; once both leave it closes after the time it
  had left. Escape now dismisses a focused toast without also closing an
  open menu, search or dialog, and the close button still does too; either
  way focus goes back to where it was instead of dropping to the page
  (WCAG 2.2.1).
- Icon-only buttons kept the text buttons' side padding, which squeezed
  their 20px icons to 12px wide.
- Closing a dropdown (the account menu, a record's ⋮ menu) by clicking a
  field outside it no longer pulls focus back to the menu's button, so the
  field you clicked keeps it.

- **Money amounts keep two decimals in edit forms (#601).** A saved 510.10 came
  back as 510.1 because amounts are stored as numbers. Edit and Renew forms,
  trade fees, the scan's "Needs review" panel and Quick check, web and
  standalone app, now show it as 510.10. Zero-decimal currencies stay whole
  (JPY 50000) and three-decimal ones get three (KWD 1.500). This is display
  only and never rounds: an amount with more decimals than its currency
  (12.345 in AUD) is shown as stored, so saving a form untouched never changes
  a stored amount.
- **Document scans read amounts without a thousands comma (#601).** "$5101.00"
  was read as 510. Rental-statement amounts with a comma ("$2,600.00") no
  longer come back blank, and a labelled line's money is preferred over a
  statement number, account number or date on the same line ("Rental
  Statement #20241108" isn't read as the rent).

- **PDF preview is no longer blank in Safari (#599).** The eye button's preview
  framed the PDF over a `blob:` URL, which inherits the app's CSP; Safari
  checks its PDF viewer against that CSP's `object-src 'none'` and drew
  nothing. Online, the preview now frames the file's own URL with
  `?inline=1`, served inline (PDFs only) with a narrow CSP of its own that
  only this origin may frame. The app's CSP is unchanged. Offline previews
  still use the cached copy, so an offline PDF preview in Safari is still
  blank. A preview that can't load (a file gone to Trash, an expired
  session) says so, and comes back by itself after the connection returns.

- **Documents named with characters outside Latin-1 download again.** A
  filename like "John’s lease.pdf" (the curly apostrophe iPhones type) or
  any non-Latin name made the file route fail with a server error, so the
  file could neither be previewed nor downloaded. The name is now sent as
  UTF-8 (`filename*`) with an ASCII fallback, on the file, Inbox, Item and
  share link routes.

- **A Reminder check the server slept through still runs.** The daily
  Reminder check, scheduled backups and email ingestion only started if the
  server was awake in the first second of their scheduled minute; node-cron
  skips a tick the process was asleep or blocked for, so that day's
  Reminders silently never went out. Each now runs once its schedule's next
  time after its last run has come, so a missed 08:00 check runs as soon as
  the server is back, however long it was down; the hourly document text
  backfill catches up the same way. A schedule changed in Settings, or a
  backup or email ingestion switched back on, starts from the save, even
  across a restart, and an env-var schedule changed across a restart starts
  from the restart. A check that fails every attempt is tried again an hour
  later, up to twice, instead of waiting for the next day. A time skipped by
  the clocks springing forward runs just after the jump, and an hour
  repeated when they fall back runs once. A 6-field env schedule now runs in
  its minute instead of never. The scheduled-job ticker also no longer leaks
  a node-cron task every minute.

- **The current page is marked by more than colour in the nav (#558).**
  The active sidebar entry, phone tab and More-sheet tile differed from the
  rest by hue alone (accent against muted text is about 1.0:1), failing WCAG
  1.4.1. They now carry an accent bar (down the left edge in the sidebar,
  along the top on phones) and `aria-current`, so screen readers announce
  it too: "page" on the link to the page you're on, "true" on a section
  link above it (Contracts on a contract, Settings on a Settings section),
  so the sidebar never claims a different current page than the Settings
  tabs. `e2e/specs/57-nav-current.spec.ts` covers both.

- **Every record page names itself in the browser tab (#558).** About 30
  pages (record detail, edit, renew and add pages for Contracts, Warranties,
  Travel, Vehicles, Properties and Items) fell back to a bare "Hearth"
  title, failing WCAG 2.4.2. They now read like "Netflix · Contracts ·
  Hearth", "Edit Netflix · Hearth" or "Add a contract · Hearth", matching
  each page's heading. A record in a turned-off module gets the generic
  title, so the tab never shows what the page itself won't. A unit test
  fails if a new page under `(app)` ships without a title.

- **Form fields, secondary buttons and filter chips have a visible edge
  (#558).** Their border used the same faint `--border` as card edges and
  dividers (about 1.5:1), below the 3:1 WCAG 1.4.11 asks of a control. They
  now use a new `--border-control` token (3.3:1 on the page and 3.6:1 on a
  card in light mode; 3.5:1 and 3.2:1 in dark mode). File drop zones and the
  Documents type picker use it too, auto-filled review fields get a full
  accent edge, and filter chips with a count of 0 are no longer faded (they
  are still pressable, so they need the full contrast). Cards and dividers
  keep the lighter `--border`. `scripts/check-contrast.mjs` now enforces 3:1 for
  the new token in both themes.

- **Inventory shows in the sidebar, and modules are listed A–Z.**
  Inventory was left out of the desktop sidebar and the phone More sheet
  even when enabled (it was only reachable from the bottom of Warranties).
  It now appears with the other modules, and the Modules nav group and
  Settings → Modules list are sorted alphabetically, the same in every
  server locale. The standalone mobile shell's More screen and module
  settings list modules A–Z too. Warranties now uses a shield icon so it no
  longer shares the box icon with Inventory.

- **Emails no longer bounce for an unqualified From address.** The default
  From, `Hearth <no-reply@localhost>`, is rejected by most SMTP servers
  ("504 5.5.2 Sender address rejected: need fully-qualified address"), so no
  email got through, password resets included. `SMTP_FROM` now defaults to
  blank, and a blank or unqualified From (including a saved
  `no-reply@localhost`) sends as the SMTP username when that's an email
  address. An unqualified `SMTP_FROM` left in `.env` is ignored the same
  way, and is only used as a last resort when the username isn't an email
  address either; Hearth refuses to send with no From at all and says why.
  To send from your own address, set `SMTP_FROM` to one on your domain
  (or remove the line to send as `SMTP_USER`). Settings → Reminders warns
  when there's no usable From address, including a blank From with a
  username that isn't an email address (SendGrid's `apikey`, SES keys), and
  refuses to save a new From that isn't fully qualified.

- **A long Test result no longer runs into the Save button.** On the
  Settings email, ntfy, email-ingestion and Ollama forms, the result of
  "Send test email"/"Test connection" now gets its own full-width row under
  both buttons.

- **A password reset email that fails to send is no longer silent.** The
  forgot-password form always shows the same message, so an SMTP error (wrong
  password, blocked port, rejected sender) left no trace anywhere. Settings →
  Security now records every reset request with its outcome (sent, no account
  with that email, throttled) and flags a failed send with the SMTP server's
  error, which also goes to the server log. A sent email whose link points at
  localhost because `APP_URL` isn't set is called out too, as is a request
  made while SMTP isn't configured. Since anyone can request a reset without
  signing in, these rows share a budget of 30 an hour across all addresses
  (one row says when logging is paused), a throttled address is noted once
  rather than per request, and emails over 254 characters are refused.
  **Rolling back** past this release: delete `security_event_logs` rows of
  type `PASSWORD_RESET_REQUESTED` and `PASSWORD_RESET_EMAIL_FAILED` first, or
  the older Settings → Security page fails to load.

- **AI egress proxy works with Pipelock again (#559).** Setting
  `AI_EGRESS_PROXY_URL` broke document extraction and the Assistant:
  provider calls were sent to Pipelock's `/fetch` endpoint, which only
  accepts GET and returns page text, so every POST came back 405. Provider
  calls now use the proxy as a standard HTTP forward proxy, which carries
  the method, headers and body unchanged. The Ollama text fallback in the
  per-domain extractors used to bypass the proxy and now goes through it
  too. New optional `AI_EGRESS_PROXY_CA_CERT` points at the proxy's CA so
  it can intercept TLS and scan request bodies; it is trusted for provider
  calls only. Gemini extraction now sends its key in the `x-goog-api-key`
  header instead of the URL. Server-only; the iOS and Android shell makes
  no AI calls.
- **A permanent delete no longer removes a record restored a moment earlier
  (#534).** Deleting permanently from Recently deleted, and Trash
  retention's expiry purge, now only delete a record that's still in Trash,
  checked in the delete itself. If a Contract, Warranty, Vehicle or Service
  record, Trip or segment, Property or anything under it, Trade or Document
  is restored between the click (or retention listing it) and the delete,
  it survives with its documents and files. A record's permanent delete
  says "That … has been restored, so it wasn't deleted."; a Document's says
  "Only a document in Recently deleted can be deleted permanently."
  Retention skips it and carries on. Inventory had this fix already (#522).
- **Recently deleted count on empty lists (#514 follow-up).** An empty
  Contracts or Warranties list no longer counts records past the 30-day
  Trash window, which are purged the next time Trash opens.
- **Document rows (#515 follow-up).** A picked Document type shows straight
  away instead of jumping back until the save lands, and goes back only if
  the save fails. After a failed "Add document" upload, picking the same
  file again retries it. A Warranty with none of its details filled in no
  longer shows an empty details card.
- **Reminder card and thresholds hint (#516 follow-up).** "Next reminder …
  by" names only the channels sending that Reminder, not every configured
  one: a channel that already sent a threshold, or is catching up, runs on
  its own schedule. The hint under the Reminder presets follows the
  scheduler for a custom value with no whole days (such as 1.5): it shows
  the household default that applies, not "No Reminders will be sent".
- **Filters sheet (#517 follow-up).** Widening the window past the phone
  layout while the Filters sheet is open closes it, instead of leaving the
  page unclickable behind an invisible dialog, and the Filters button
  tells screen readers whether its sheet is open.
- **Scanned contract category (#519 follow-up).** A scanned title such as
  "Mobile phone warranty" is now guessed as Warranty rather than Telecom or
  Utility.
- **Search suggestions (#520 follow-up).** Pressing Cmd/Ctrl-K while
  Search is open reloads Recently viewed and Needs attention instead of
  leaving them blank, a one-character query shows the "type at least 2
  characters" hint instead of the suggestions, and typing or picking a chip
  clears the highlighted row so Enter can't open a row from the old list.
  Needs attention in Search is now the top three of the dashboard's queue,
  so record housekeeping (unconfirmed scanned details, a passed auto-renew
  end date) fills in when fewer than three things are due.
- **Inventory writes follow the record rules (#471).** Creating, deleting,
  restoring and permanently deleting an Inventory item now go through record
  commands, from the forms, import, offline sync and Trash retention alike.
  A new item can no longer be linked to a Warranty in Trash (the form, and
  an offline create, now say "That warranty doesn't exist or has been
  deleted."), and other save failures are no longer misreported as a
  missing warranty. Deleting an item that's already in Trash, for example
  by replaying an offline delete, no longer restarts its 30-day Trash
  clock. Restoring an item now refreshes its own page.

- **Docker image is about 74% smaller (#518).** The amd64 image goes from
  698 MiB to about 180 MiB compressed. The runner now ships Next's
  standalone output instead of the project's full production `node_modules`.
  File ownership is set as files are copied, rather than by a `chown -R`
  that wrote every file a second time. The Prisma CLI for `prisma migrate
  deploy` is installed by itself under `/opt/migrate` (`docker/migrate/`).
  Migrations still run automatically at container start, and existing
  `./data` volumes upgrade in place. glibc-only native binaries that could
  never load on Alpine are dropped, and the APK index cache no longer lands
  in the image. A new `Docker image` workflow builds the image on relevant
  PRs, fails if the image exceeds a 200 MiB budget, and runs a container smoke test
  (`scripts/docker-smoke.sh`) covering a fresh install and an upgrade from
  the latest release. `docker-publish.yml` runs the same checks before it
  pushes.

- **PDF export returned 500 in the Docker image (#523).** Every "Export
  PDF" failed with `ENOENT … Helvetica.afm`, because webpack bundled
  `pdfkit` and left its font data behind. `pdfkit` is now a server external
  package, so its data files ship with it.
- **Document auto-fill read ungrouped amounts short.** "$1234.50" was read as
  123 and "$1000" as 100 because the amount pattern stopped after three
  digits without a thousands separator. It now reads the whole amount, grouped
  or not, and skips a malformed one instead of keeping part of it.

## [0.20.1] - 2026-10-31

### Fixed

- **Android release assets were not published for v0.20.0.** The new
  "Verify release signatures" step in `android-build.yml` rejected the signed
  APK even though Gradle signed it with the release keystore, so the APK/AAB
  were never attached to the v0.20.0 Release (the Docker image did publish).
  The check now looks for the release key's certificate digest anywhere in
  `apksigner`/`keytool` output instead of on one exact label, and prints the
  certificate digests it saw when they don't match. Digests are public, so
  this exposes nothing secret.

### Added

- **Document scanning copes without pdftotext or tesseract (#480).** On a
  server without poppler-utils or tesseract-ocr (bare-metal `npm run start`,
  serverless), the missing tools are detected (and re-checked about once a
  minute, so installing them needs no restart) and stage 1 is skipped:
  uploads go straight to the household's cloud AI key, or attach unparsed
  with a message saying text extraction isn't available on this server,
  instead of reading like a blank document. Ollama, which only sees
  extracted text, is no longer called with empty text. Settings → System
  settings shows which local extraction tools are installed, and flags a tool
  that is installed but can't run (permissions, timeout). Docker installs,
  which ship the tools, behave as before.

### Changed

- "Trash" is now called "Recently deleted" everywhere it's shown: the Settings
  section and page, delete confirmations, toasts and error messages. The
  confirm button on a restorable delete now says "Delete" (was "Move to
  Trash") and the toast says "Moved to Recently deleted." (still with Undo),
  so it reads differently from "Delete permanently". The standalone mobile
  shell, which has no Recently deleted page, no longer names one: a deleted
  Document says "deleted." with Undo, and its record's delete confirmation says
  the documents are kept for 30 days. Edit-form pickers mark a linked record
  that has been deleted as "(deleted)" (was "(in Trash)").
  The `/settings/trash` route and internal names are unchanged.

## [0.20.0] - 2026-10-31

### Fixed

- Android release build (`android-build.yml`) failing since v0.18.0: R8 aborted
  with missing `com.google.errorprone.annotations.*` / `javax.annotation.*`
  classes referenced by Tink (via the encrypted-SQLite plugin). Added the
  matching `-dontwarn` rules plus keep rules for the Capacitor/RevenueCat
  plugin packages, sqlcipher (`net.zetetic.database.**`, JNI native methods)
  and Tink's protobuf fields in `proguard-rules.pro`. Minification stays on.
- `android-actions/setup-android` v3 failed on current runners; bumped to
  v4.0.4.
- Manual-dispatch releases (`release.yml`) never built the Docker image or the
  Android APK/AAB (v0.19.2 shipped with neither), because tags created by the
  `GITHUB_TOKEN` don't fire push-triggered workflows. `release.yml` now
  dispatches `docker-publish.yml` and `android-build.yml` against the new tag,
  waits for both (dispatched or tag-push) builds to finish, and fails unless
  the APK/AAB are attached to the Release and the Docker image is on Docker
  Hub, so a green release run means the artifacts were actually published.
- `android-build.yml` now always builds the release variant (unsigned when not
  a signed tag run) so manual runs exercise R8, and no longer builds the debug
  APK when dispatched against a tag.

### Security

- `nodemailer` 10.0.16 → 10.2.1 and `mailparser` → 3.12.4, fixing three
  high-severity "interpretation conflict" advisories in nodemailer
  (SNYK-JS-NODEMAILER-21663365, -21663367, -21663373).
- `fast-uri` override 3.1.8 → 3.1.9, fixing four moderate-severity URI
  parsing advisories (scheme spoofing, host confusion, path equivalence and
  scheme injection; GHSA-w74x-v6f9-j3xg, GHSA-wjr9-j795-jxcr,
  GHSA-xhq7-xmqj-769h, GHSA-333x-w4r6-6crp). The remaining low-severity
  `npm audit` entries all trace to `@simplewebauthn/server` 9.x and are
  tracked in #376.
- **Signing out clears this device's offline data (#424).** Sign out now
  deletes the service worker's cached pages and data (and serwist's record
  of their URLs), the offline write queue and offline Documents, then does
  a full page load to the sign-in page, so Back can't show the previous
  user's pages and the next person to use a shared browser can't see or
  replay any of it. If changes are still waiting to sync, including ones a
  sync is sending right now or left mid-sync by a closed tab, it first
  waits for that sync and asks: Sync now (signs out only once they've
  synced), Discard and sign out, or Cancel. Signing out while offline is
  refused, and if the server can't be reached anyway, the tab stays signed
  in with offline use working, rather than half signed out. Other open
  tabs reload, and Escape on a phone closes just the prompt, not the More
  sheet behind it. When a session ends without Sign out (a password change, an
  expiry), the sign-in page drops offline Documents and cached lists too,
  keeping only the write queue for that user's return. Offline data is
  also tied to the user who stored it: a different user signing in never
  sees the last user's queued changes or downloads and purges them,
  `/api/sync` refuses a change queued by another account, a read-only
  member can't queue changes offline (one made read-only is told their
  queued changes can't be saved, and can discard them), and the service worker serves no
  cached signed-in page once nobody is signed in or the session has
  expired. Changes queued before this release carry no owner: the first
  member who can write to sign in takes them on (a read-only member's
  sign-in purges them instead), and offline Documents and cached lists
  from before it are purged. If someone other than the person who queued
  them is that first writer, they'll sync under that member's account.
- Android release signing is now tag-only: `android-build.yml` signs only on a
  `v*` tag with the secrets present; branch and `main` runs build unsigned
  (`*-unsigned` artifacts, 7-day retention). Decoded keystore is deleted at
  the end of every run.
- Signing and Docker Hub jobs use a `release` environment (owner restricts it
  to `v*` tags and moves the secrets into it; see README "Releasing").
- `release.yml` and `docker-publish.yml` refuse to run outside `main` or a
  `v*` tag; `release.yml` validates the version input and no longer
  interpolates inputs into shell scripts; `actions: write` is held only by the
  small `artifacts` job; Docker `latest` moves only for the highest stable
  release.

### Added

- **Standalone shell: Recently deleted documents (#488).** More, Settings and
  Documents now open a "Recently deleted documents" list of Documents in
  Trash, newest first, with the record each belonged to, the date it was
  deleted and the days left before it is removed for good. Each has Restore,
  which puts the Document back in its version chain, and Delete permanently,
  which asks first and removes the file and row together by the same purge the
  30-day cleanup uses (matching Settings, Trash on the web). A Document whose
  record was deleted is listed for its 30 days with only Delete permanently,
  since the shell can't bring the record back. Only one restore or delete runs
  at a time, so a Restore can't race a permanent delete. Restore refuses a
  Document whose file is gone (it stays in Trash), and a permanent delete
  keeps a file that another Document row still uses.
- **Covers: a Contract can supply a Vehicle's insurance and rego dates (#456).**
  A new **Vehicle registration** Contract category joins Car insurance. A
  Contract Covers a Vehicle when it is linked to it, in one of those two
  categories, not cancelled or in Trash, and has an end date. Its end date
  then *is* the Vehicle's insurance expiry (car insurance) or rego expiry
  (registration): the Vehicle page shows the date read-only with a link ("From
  Allianz policy →") and the list shows the same date, the Vehicle's own Due entry and Reminders for
  that date are switched off so only the Contract's fire, and the Vehicle's
  edit form shows the date read-only. With several Covering Contracts the one
  ending last wins; when the Contract is cancelled, trashed, unlinked or
  loses its end date, the Vehicle's manual date takes over again (nothing is
  overwritten). With no covering Contract the manual date stays, with the hint
  "Add the policy as a contract to track cost and documents". The Vehicle
  page gets "Add insurance" and "Add registration" shortcuts (and the
  Property page "Add insurance") that open the contract form pre-linked and
  pre-categorised, and a registration Contract's cost shows in Spending. The
  Assistant and MCP report the same derived dates (and which Contract supplies
  them), calendar feeds leave the Vehicle's duplicate event out, and the
  standalone shell follows the same rules, with a Category picker, a vehicle
  link on its contract form and the same shortcuts. No schema migration.
  A Contract awaiting review never Covers, so an unconfirmed extraction can't
  replace a typed-in date. When a Contract is cancelled, unlinked or
  re-categorised, its page says which of the Vehicle's own dates applies
  again (and when it has already passed). Contract pages and cards say
  Covers the Vehicle, search finds registration Contracts for rego and
  registration, the vehicle records export gains the effective and own
  rego and insurance dates, and the Assistant's needs-attention vehicle list
  now uses the same Due policy as What's due. A fixed-term Covering Contract
  that has passed its end date has simply ended, so the Vehicle's date shows
  as Overdue from that end date (web and standalone shell) instead of the
  lapse going unannounced; a renewal entered as a new Contract takes over.

- **Archive a Vehicle or Property you no longer have (#355).** Archive (in
  the record's More actions menu, with Undo) marks a Vehicle as sold or a
  Property as sold or its lease ended; Restore on the record's page puts it
  back. It is not Trash: the record stays, with its Service or Maintenance
  records, Tenancies and Documents, in an "Archived" section at the foot of
  its list, and Search still finds it, marked Archived. An Archived Vehicle
  has no Due entries, so no Reminders, and an Archived Property's current
  Tenancy no longer reminds about its lease end. Both leave Needs
  attention, Upcoming, the iCal feed, the dashboard counts, `whats_due` and
  the Assistant's and MCP's vehicle and property lists, and an Archived
  Vehicle is never "missing key details". An Archived Property's valuation
  no longer counts toward net worth. They're also left out of the pickers
  for linking new Contracts and Warranties, but stay in the Inbox and Import
  filing pickers, labelled "(archived)", for late paperwork. The vehicle and
  home CSV exports gain an Archived column, and an Archived record's page
  lists the active Contracts still linked to it. Contracts
  linked to an Archived Vehicle or Property keep their own Reminders, since
  a Contract is its own Due source. Items follow after #380. The standalone
  mobile shell has the same Archive and Restore, an Archived filter chip, and
  stops local Reminders for archived records (standalone schema version 11:
  `archived_at` on vehicles and properties; older backups import as not
  archived).
- **Licence: AGPL-3.0-only.** Hearth now has a `LICENSE` file (the GNU Affero
  General Public License v3.0), a `license` field in `package.json`, and an
  updated README "License" section. This is the licence a managed host such
  as PikaPods needs before it can list the app.

- **Health check endpoint and hosting notes (#477).** `GET /api/health`
  answers `200 {"status":"ok"}` when the app can read its database file, and
  `503 {"status":"unavailable"}` when it can't. The result is reused for 5
  seconds. It needs no login and returns nothing else, so managed hosts such
  as PikaPods and Render, and uptime monitors, can use it. Docker Compose users
  can add a `healthcheck` that runs
  `wget -qO- http://localhost:3000/api/health`; the image itself doesn't
  define one. README gains a "Deploy" section listing what any Docker host
  needs (image, port `3000`, volume at `/app/data`, health check, env vars),
  and fixes the container's database path in Quick start
  (`/app/data/app.db`, not `/data/app.db`). `docs/deployment/one-click.md`
  assesses PikaPods (go once Hearth has a licence and the owner applies),
  Render (go) and Vercel (still no-go; `vercel.json` keeps deploys off), with
  costs, data custody and security notes. Follow-ups: #478–#482.

- **Deploy to Render (#477).** A `render.yaml` Blueprint and a README button
  set up Hearth on the household's own Render account. It runs the published
  Docker image (needs the first release after v0.19.2, or later) on a 2 GB
  instance with a 1 GB persistent disk at `/app/data`, and health-checks
  `/api/health`. Render generates `AUTH_SECRET`, `ENCRYPTION_KEY` and
  `SETUP_TOKEN`, and asks for `TZ`. It costs about $25/month, or about $7 on
  the 512 MB instance for households that rarely scan documents (Render's
  October 2026 prices). The free tier can't keep data.

- **Renew a Contract.** Renew on a Contract's page, its Due banner and
  Needs attention opens a short form for the next Term: new start and end
  dates and cost, pre-filled from the current Term (it starts the day after
  the current end date and lasts as long; an auto-renewing Contract that's
  several Terms late skips ahead to the Term running now), plus an optional
  Document that's scanned to fill in the dates. The form warns when the new
  end date has already passed, and asks which Document was the paperwork
  for the Term being kept when there's more than one. Saving keeps the
  current Term's dates, cost and Document under a new **Previous terms**
  section instead of overwriting them, and the cost shows how it compares
  with the prior Term ("+12% vs prior term"). Reminders restart for the new
  end date and the Contract leaves Needs attention. An auto-renewing
  Contract past its end date gets its new end date the same way. Fixed-term
  Contracts and Contracts with no end date don't offer Renew. Renewing goes
  through the Contract command, and `get_contract` (MCP and the Assistant)
  lists previous terms. The standalone app has the same Renew form and
  history (#353).
- **Reminders for a tenancy's lease end.** The current tenancy of a rented
  property now gets Reminders before its lease ends, linking to the
  property: an email headed `Reminder: lease for "Beach Flat" ends in 30
  days`, an ntfy push titled `Lease for Beach Flat ends in 30 days`, and a
  webhook. The tenant's name is only in the email; ntfy and webhooks leave
  it out. It uses the household default thresholds unless the tenancy
  sets its own: the tenancy form has a new "Reminder thresholds" field,
  which also sets how early the lease end shows as Due. The property page
  has a "Lease reminders" health card, a failed lease Reminder shows on the
  dashboard and in Settings' reminder roll-up, and webhooks get a new
  `tenancy.expiring` event (see README → Webhooks). The standalone app
  schedules a local notification for the lease end too (#388).
- **Household timezone.** Admins pick any timezone in Settings → Household
  & System; until then it follows the server's `TZ`, else the server's own
  zone, else UTC. Reminders and due dates will count days in it, so every
  member sees the same count, while each member's own timezone still only
  changes how times are shown. Members see it read-only on their Settings
  page (#383).
- **One set of Due rules.** `src/lib/duePolicy.ts` works out every
  record's Due entries (a Contract's notice deadline or end date, a
  Warranty's end date, a Vehicle's rego, insurance and service dates, a
  Tenancy's lease end) with their days left, state and label, counted in
  the household's day. Its rules are pinned by a shared case file,
  `tests/fixtures/due-policy-cases.json`, which replaces the
  `contractTiming` unit tests and which the standalone app will run too.
  The Reminder schedule and every screen use it; see "Every screen follows
  the Due rules" under Changed (#383, #384).
- **Reminders link to the record.** Email reminders include an "Open it in
  Hearth" link; ntfy notifications open the record when tapped and add an
  Open action. Links are only included when `APP_URL` is set, and Settings
  → App shows a nudge when reminder delivery works but `APP_URL` is
  missing (#352).
- **"Send test reminder" sends the real thing.** On a contract, warranty
  or vehicle page it now sends that record's own reminder, so you can see
  exactly what will arrive (#352).
- **Subscribe from Upcoming.** A "Subscribe in your calendar" button on
  Upcoming opens the calendar feed controls in place, with a `webcal://`
  link that hands the feed straight to your calendar app (#368).
- **Undo after deleting.** Deleting a contract, warranty, vehicle,
  property, inventory item, trip, home/vehicle item or document shows an
  Undo button for 8 seconds that restores it from Trash. An offline delete
  can be undone before it syncs. Toasts can now be dismissed (#371).
- `MAP_TILE_URL`, `MAP_TILE_ATTRIBUTION` and `MAP_TILE_SUBDOMAINS` choose
  the property map's tile source; the Content-Security-Policy follows the
  configured host (#338).
- **Standalone mobile mode caught up with the connected app.** The offline
  standalone shell (`ios-shell/www`, shared by the Android and iOS Capacitor
  builds) hadn't been updated since it first shipped and had drifted behind
  87 commits of web-app changes. It now has: a warranty-to-property picker
  (with the same "no properties yet" / "enable the Property module" hints as
  the connected app, #239), inventory-to-warranty linking with a reverse
  "Linked inventory" list on the warranty's detail page (#241), a vehicle
  "Next service due" date wired into the same reminder/calendar/attention
  pipeline as rego and insurance expiry, "Missing info" completeness filters
  and dashboard stat cards for policies and warranties (#328), and the
  "Policies & contracts" / "Purchases & warranties" terminology (#332). The
  standalone SQLite schema version moves to 8 for the new columns, migrated
  automatically for existing installs. Flight-status tracking, per-field
  extraction review, and inline home/vehicle linking during inbox review stay
  connected-mode only — see the code comments in `ios-shell/www/app.js` for
  why each doesn't have a standalone equivalent.
- **Standalone mobile mode is now a paid unlock; connected mode stays free.**
  Connecting the app to your own self-hosted server is unchanged and free.
  Using Hearth fully offline on-device (standalone mode) now requires a
  one-time, non-consumable in-app purchase, handled via RevenueCat
  (`@revenuecat/purchases-capacitor`) so App Store and Play Store billing
  share one entitlement check. The purchase is checked once per app launch
  (cached locally by the RevenueCat SDK afterward, so it still works
  offline) and gates both the initial "Use on this device" choice and the
  app's boot-time resume of a previous standalone session. A new paywall
  screen shows the live price, a Buy button, and a Restore purchases button.
  Requires a RevenueCat project and matching App Store Connect / Google Play
  Console non-consumable products to be set up before shipping — see the
  comments beside `REVENUECAT_API_KEY_IOS`/`REVENUECAT_API_KEY_ANDROID` in
  `ios-shell/www/app.js`, which are placeholders pending that setup.
- `android-check.yml`: path-filtered pull request check (plus a weekly run)
  that runs `cap sync android` and an unsigned `assembleRelease` (R8) so Android-only breakage surfaces before a release. A failing scheduled run
  opens an issue.

### Changed

- **An empty `APP_URL` now counts as unset (#477)**, so links fall back to
  `http://localhost:3000` instead of being built from an empty string. On
  Render, an unset `APP_URL` uses the service's own `RENDER_EXTERNAL_URL`.
  An explicit `APP_URL` still wins.

- **Public paths match whole path segments (#477).** The routes that need no
  login (`/login`, `/setup`, `/api/cron`, `/api/health` and the rest) now
  match the exact path or a sub-path, not any path that merely starts with
  the same letters. A future route such as `/api/health-admin` or `/setupx`
  can't become public by accident.

- **Colour only for Overdue and Due soon.** One mapping,
  `statusTone` in `src/lib/statusTone.ts`, now sets the colour of every
  status pill and banner: Overdue is red, Due soon is amber, and Ended,
  Lapsed, Cancelled, Needs review, needs a new end date and other
  Housekeeping are a grey pill. A date outside its due-soon window is plain
  grey text with no pill, so a far-off "Expires 31 Dec" is no longer green.
  Needs review is grey everywhere (it was amber on the dashboard and the
  list counts). Other Housekeeping is grey too: Missing key details,
  "Not configured" reminders and backups, stale property valuations, and
  changes waiting to sync. So are Tax deductible, the current Tenancy and
  Trade types. A flight is coloured only when it's cancelled, has an
  incident or is diverted. Document types, asset classes and the "Latest"
  version tag are grey rather than blue. The standalone shell matches:
  its plain badge is grey rather than purple, Needs review, Held, setup
  states (No date, No thresholds, Invalid date), Important, Hidden and Off
  are grey, and a record whose reminders can't run counts only as Missing
  setup, not also as Due soon. Its red, grey and tints are adjusted so
  badge and card text is at least 4.5:1 in both themes (#412).

- **One Document list (#397).** Every record's Documents use the same list:
  Contracts, Warranties, Maintenance records, Service records, Inventory
  items, Trip segments, Rental statements and Trades. Each Document shows
  its Document type, a star, a preview for PDFs and images, and Move to
  Trash with Undo, and re-uploads are grouped under the latest version.
  Trip segment, Rental statement, Maintenance record, Service record,
  Inventory and Trade Documents gain the star, type and version history;
  Contract Documents gain the preview. Trade Documents are no longer drawn
  as chips on the holding page. The seven per-record list components are
  replaced by `src/components/DocumentList.tsx`. A version in Trash no
  longer splits its Document in two: the list follows the chain past it,
  including when a new version is filed on top of one in Trash. Older
  versions show their own preview and type, and a star they still have
  (a new version doesn't inherit it), so it can be removed. The row's
  buttons are 44px touch targets. HEIC photos are no longer previewed or
  thumbnailed, since most browsers can't show them, and an unrecognised
  stored type shows no pill instead of the raw value.
- **One set of Contract queries for MCP and the Assistant, plus `whats_due`
  (#394).** Both now call the same queries in `src/lib/domainQueries.ts`,
  so they return the same answer:
  - **Contract shape (breaking for MCP clients).** Every Contract tool
    returns contacts and `isTaxDeductible` alike, plus `due` (the Due
    policy's entries: field, date, daysLeft, state, label) and a top-level
    `state`. `startDate` and `endDate` are now calendar days
    (`YYYY-MM-DD`) instead of UTC-midnight timestamps; `createdAt` and
    `updatedAt` stay timestamps. The old day-count fields are gone (see
    Removed), with no deprecation period.
  - **`upcoming_renewals`** lists Contracts with a notice deadline or end
    date within N days (default 30), soonest first, so the Assistant now
    counts to the notice deadline too (#351). Expired Contracts are
    included as overdue, and an entry in state `later` is not Due (outside
    its due-soon window, or an auto-renewing Contract's renewal date).
    Ended, Cancelled and auto-renewing ones waiting on their new end date
    are left out.
  - **`spend_summary`** converts to one currency the way the dashboard and
    Spending page do, so its total matches "about $X a month". It takes an
    optional ISO 4217 `currency` (default: your preferred currency in the
    Assistant, the first admin's over MCP; a household currency setting is
    #453), may fetch current exchange rates, and lists
    `unconvertedCurrencies` instead of adding them as-is. `byCategory`
    now leaves out categories with no monthly spend (one-off charges, or
    a currency with no rate) instead of listing them at 0.
  - **New read-only `whats_due` tool** on both: every Due entry (due soon
    or overdue) within N days across Contracts, Warranties and, when
    enabled, Vehicle dates and Tenancy lease ends, the same entries Needs
    attention lists as Due.
  - The Assistant also gets `get_contract`, and both share their Contract
    tool descriptions, now in the glossary's terms. `get_contract` no
    longer lists trashed documents.
- **CI split into separate required checks.** `.github/workflows/ci.yml` replaces
  `e2e.yml` with one job per check: `typecheck`, `lint`, `unit`, `build`, `e2e`
  and `standalone`. A failing lint step no longer shows up as an "e2e" failure.
  `next build` now runs on every PR (before, only the Docker Scout image build
  ran it), and the standalone shell suite now runs in CI. `main` has a
  ruleset that requires these checks, plus Docker Scout, CodeQL and Codacy,
  before a merge, and blocks force-pushes and deletion.
- **Unit test coverage.** `npm run test:coverage` (Vitest + v8) reports
  coverage. CI posts a summary on every run, fails if coverage drops below the
  floor in `vitest.config.ts` (30% lines today), and uploads it to Codacy
  once the `CODACY_PROJECT_TOKEN` secret is set.
- **Dependabot version updates.** A weekly npm and GitHub Actions schedule,
  with minor and patch bumps grouped. Major bumps of `@simplewebauthn/*` and
  `next-auth` are held back: bumping one alone broke `main` (#443, reverted
  in #459), and #376 upgrades them together.

- **Standalone shell wealth parity (#440).** The offline shell's dashboard now
  lists net worth the way the web Wealth page does (#404): a Net worth total
  with its parts beneath — Shares, ETFs and crypto, Property and Items, each
  shown only when its module is on — and the listed parts add up to the
  total. Its generic CSV trade import reads the optional Asset Class and
  Exchange columns and creates a CRYPTO holding when either says Crypto
  (case-insensitive); a row with neither stays SHARE, and the class is never
  guessed from the ticker.
- **One navigation on phones (#407, #369).** The bottom bar and its More
  sheet are now the only way around on a phone; the menu button and
  edge-swipe drawer are gone (the desktop sidebar is unchanged). More lists
  every destination the bar doesn't, plus your name and Sign out, so phone
  and desktop navigation match. Upload and the Inbox aren't nav entries:
  Upload stays a button in the Dashboard and Documents headers (#401), and
  the Inbox is a tab on Documents. The number of Documents waiting in the
  Inbox shows as a badge on Documents, in both the bottom bar and the
  sidebar.
- **List page headers fit on a phone (#369).** Below tablet width the page
  heading keeps its own line, Export (CSV or PDF) moves into the ⋮ menu
  beside it, and the Add button runs full width underneath, on Contracts,
  Warranties, Properties, Vehicles, Travel, Inventory and Wealth. Section
  buttons on property and vehicle pages, "Send test reminder", Help's report
  button and Spending's totals no longer wrap or overflow at 360px.
- **One name for each thing (#362).** The nav, page headings, browser tab
  titles, buttons, back links, Trash and Help now use the same words as
  `GLOSSARY.md`:
  - "Policies & contracts" is **Contracts** and "Purchases & warranties" is
    **Warranties** again, so the mobile bottom bar labels fit on one line.
    (Warranties becomes Items with #380.) Search still finds records by the
    old words.
  - The Spend page is **Spending**, Help's heading is **Help**, and the
    Property module is **Properties** in the nav and on its page.
  - Vehicle and property entries are **Service records** and **Maintenance
    records**, a let-out property's page is **Tenancy**, and "Home or
    property" is **Property**.
  - Every back link uses one component with an arrow icon and the
    destination's name ("Back to Warranties"), including new back links on
    edit pages, the Settings sub-pages and Upload. "← Back to products" is
    gone.
  - Trash-backed deletes confirm with **Move to Trash** and say **Moved to
    Trash** with Undo.
  - "Expiring soon" is **Due soon**, reminder fields are **Reminder
    thresholds**, and the contract number field is **Contract number**.
  - en-AU spelling: Licence plate, Uncategorised, colours.
  - Sign-in says "Forgot your password? Ask your admin." when email isn't
    configured.
  - Help's answers point only at pages and Settings sections that exist,
    checked by a new unit test (`tests/unit/help-faq-labels.test.ts`).
  - The standalone mobile shell uses the same nouns.
  - Search results and Documents rows for a maintenance record, rental
    statement or trade link to a page that exists (the property, its
    Tenancy page, or the holding) instead of a 404.
- **Every screen follows the Due rules (#384).** The Contracts, Warranties
  and Vehicles lists and their cards, the "Expiring soon" and "Expired"
  filters and their counts, the dashboard's Needs attention, Search,
  Upcoming, the iCal feed and the detail-page banners now all ask the one
  Due policy, so the same record reads the same everywhere. What you'll
  notice:
  - Warranties past their end date read **Lapsed** and leave Needs
    attention. The Warranties list's "Expired" chip is now "Lapsed", at
    `?due=lapsed`; old `?due=overdue` and `?expired=true` links to it
    redirect there.
  - Fixed-term Contracts past their end date read **Ended**. Only
    manual-renewal Contracts read **Expired**. A fixed-term Contract ending
    soon is still Due but no longer offers "Renew".
  - An auto-renewing Contract past its end date is no longer "Expired": it
    becomes a Housekeeping row, "Set the new end date". Its end date is
    never Due, only its notice deadline.
  - A rented Property's lease end is Due as it approaches. Once it passes,
    it becomes a Housekeeping row, "Lease ended — set the new lease end",
    and the property page shows a banner for it.
  - "Expiring soon" means inside each record's due-soon window (its
    largest Reminder threshold, else the household default) instead of a
    fixed 30 days. The dashboard's empty state reads "Nothing due".
  - A Vehicle's rego, insurance and service dates are separate rows in
    Needs attention, each with its own state, and the vehicle page now has
    a banner for each one that's due soon (warning) or overdue (danger).
  - Badges show the policy's labels ("Cancel by 4 Nov", "Expires today",
    "Expired 3 days ago", "Ended 2 Oct", "Lapsed 1 Sep") instead of
    "12d left". Lapsed, Ended and "Needs new end date" are neutral, not red.
  - A Contract or Warranty ending today is due soon ("today"), not Expired.
  - Day counts follow the household timezone.
  - Cancelled Contracts leave Upcoming and the iCal feed. The feed calls a
    Contract's end date "renews", "ends" or "expires" by its renewal type,
    and a Warranty's "warranty ends", and it now includes the current
    Tenancy's lease end.
  - A Property's current Tenancy is its most recent lease (latest lease
    start), so back-entering an older lease doesn't replace it.
  - Search has no end-date range of its own; its "Expiring soon" filter
    matches the lists exactly, Vehicles included.

  The MCP server and the Assistant move onto the same rules in #394.
- **Upcoming shows what's coming up (#402).** It now runs from today to
  the horizon you pick, with no history: anything overdue is in Needs
  attention instead. Service and Maintenance records and Trip segments
  never read "Expired", and Trips show while any of them is still ahead.
  Record-type tags use the glossary's nouns ("Warranty", "Service record",
  "Maintenance record", "Trip", "Tenancy"), month headers are in sentence
  case, and a rented Property's lease end appears too.
- **One definition of Missing key details (#395).** The Contracts,
  Warranties and Vehicles lists, Search and the dashboard now share one set
  of filter rules (`src/lib/recordFilters.ts`), so a count always matches
  the list it opens. A Contract is missing key details when it has no end
  date (unless it auto-renews) or a cost with no billing frequency; contract
  number no longer counts. A Vehicle is missing key details when it has
  neither VIN nor plate. Cancelled and deleted records never count. The
  dashboard shows one "N contracts are missing key details" row (the
  separate "cost but no billing frequency" row is folded in), plus a
  Vehicles row, and each row in the filtered list says what is missing
  ("No end date", "No billing frequency", "No VIN or plate").
- **New list filter URLs (#395):** `?due=soon`, `?due=overdue`,
  `?missing=details`, `?review=1`, `?noDocument=1`, `?important=1`. Old
  links (`?expiring=30`, `?expired=true`, `?missingInfo=true`,
  `?needsReview=true`, `?missingDocument=true`) redirect to them, and
  Search still accepts its old `filter=` values. Following a dashboard link
  now shows the filter as an active chip with Clear all.
- Search's "Missing date" and "Missing identifier" chips are merged into
  "Missing key details", and its "Expiring soon" counts to a Contract's
  notice deadline, as the Contracts list does. The "Missing document" list chip is now "No
  document". "Expired" on the Contracts list leaves out Cancelled
  Contracts, matching the dashboard (#395).
- **Every Document goes to Trash.** Deleting a Document on a Trip segment,
  Rental statement or Trade now moves it to Trash with Undo, like every
  other Document, instead of deleting it for good. Trash lists and purges
  Documents of every kind, and those three kinds now keep the Document
  type chosen on upload. An offline Document delete also goes to Trash
  when it syncs (it used to delete the file outright) (#396).
- **Trip segments, Rental statements, Trades, Tenancies and Property
  valuations go to Trash.** Deleting one now says "Moved to Trash" with
  Undo instead of deleting it for good; its Documents stay with it, and it
  can be restored from Settings → Trash (once the Trip or Property it's
  under is restored) or deleted permanently there, which removes its files
  too. The 30-day Trash purge covers them. While one is in Trash it's
  read-only and left out of the Trip, Rental and Holding pages, Upcoming,
  the calendar feed, exports, search and the Documents page, and a Trade or
  valuation in Trash no longer counts towards holdings, cost basis or net
  worth. A Tenancy in Trash gets no lease-end Reminders, and the 30-day
  purge clears its sent-Reminder log. A CSV import row that matches a
  Trade in Trash restores that Trade rather than adding a second one. A
  Contract still linked to a Tenancy in Trash shows as unavailable in the
  link list, and linking it says why. Offline deletes of all five sync to
  Trash, and a Tenancy edit made offline is now refused if someone else
  changed it first. Maintenance records in Trash no longer show in search
  either (#427).
- Search, the Documents page and the dashboard's Document counts leave out
  Documents in Trash, and Documents whose record is in Trash. A Document
  can only be deleted permanently from Trash, and a Restore or Delete in
  Trash that fails now says why (#396).
- All Document files are served from one address, `/api/documents/<id>`,
  which returns 404 when the Document's module is turned off or it, or its
  record, is in Trash. The old per-module addresses (`/api/vehicles/documents/…`,
  `/api/travel/documents/…` and so on) redirect there, so existing links
  and offline copies keep working (#396).
- **Plain colour palette.** The Stripe-derived tokens (purple accent, navy
  text, indigo dark mode, `shadow-stripe` card shadows) are replaced by
  neutral greys with one blue accent, in light and dark. Every text colour
  is at least 4.5:1 on the page and card backgrounds and on its own pill
  tint, borders are visible in both themes, and native inputs and date
  pickers follow the theme (`color-scheme`). `scripts/check-contrast.mjs`
  checks this and runs in `npm run test:unit`. Hard-coded Tailwind colours
  (amber, slate, blue and others) now use the theme's danger, warning or
  neutral tones; Upcoming's coloured record-type pills are plain text.
  Uppercase section labels are sentence case, and the Sparkles icon and
  the Wealth donut chart are gone, the latter replaced by a plain
  allocation list (#408).
- Reminder dates follow each recipient's date format preference (#352).
- `vehicle.expiring` webhook event: vehicle reminders now carry
  `"field": "regoExpiry" | "insuranceExpiry" | "nextServiceDue"` and link
  to `/vehicles/…`. Previously they were sent as `contract.expiring` with
  a `/contracts/…` URL that didn't resolve. Webhook `url` is `null` until
  `APP_URL` is set (#352).
- Contract "Mark as cancelled / active" moved from the page header into
  the ⋯ menu, and is offered beside Renew when a contract is expiring
  (#370).
- One "Linked to" select, grouped by Homes and Vehicles, on the contract
  and warranty forms, Upload and the Inbox, with an "add one" hint when a
  module is on but empty (#370).
- AI extraction and assistant settings start at "Not configured" instead
  of pre-selecting a provider (#346).
- The email reminder preference names everything it controls (#347).
- The mobile capture button only shows on the dashboard and Documents
  (#348).
- Warranty uploads have one labelled "Document type" select (#350).
- Vehicle and Service record writes go through one command module
  (`src/lib/commands/vehicles.ts`) shared by the server actions, offline
  sync and Trash retention, instead of being written separately in each
  (ADR 0003). An offline Vehicle edit now records who made it, as an online
  one does. Vitest command tests run against a temporary migrated SQLite
  database (`tests/helpers/testDb.ts`) (#389).
- Trip and Trip segment writes go through one command module
  (`src/lib/commands/trips.ts`) shared by the server actions, offline sync,
  Trash retention and the flight status and distance lookups (ADR 0003).
  An offline Trip edit now records who made it, as an online one does
  (#391).
- Property, Maintenance record, Tenancy, Rental statement and Property
  valuation writes go through one command module
  (`src/lib/commands/home.ts`) shared by the server actions, offline sync
  and Trash retention (ADR 0003). An offline Property edit now records who
  made it, as an online one does, and Property valuations are now refused
  while the Property module is off, like every other Property record. A
  Property in Trash (and a Maintenance record in Trash) can't be edited or
  added to, offline or online, until it's restored (#390).
- Extraction review, Confirm details and Cancel / Reactivate now write
  Contracts and Products through their commands
  (`src/lib/commands/contracts.ts`, `products.ts`) like every other update
  (ADR 0003). A review's corrections, clearing Needs review and marking its
  fields reviewed land together or not at all, and a status change records
  who made it and refreshes the same pages as an edit. A Contract or
  Product in Trash can't be edited, Cancelled, Reactivated or confirmed
  until it's restored. A review that blanks a title, provider or
  description, makes one too long, enters a value that isn't a number or
  date, or leaves an end date before the start date (a warranty end before
  the purchase date) is now refused with a message, where it used to fail
  as "Record no longer exists", cut the text short or quietly clear the
  field. An Assistant change that links to a Property or Vehicle that
  doesn't exist or is in Trash is refused with a message, and if saving a
  confirmed Assistant change fails, the card says so and can be retried
  instead of staying on "Saving…" (#393).
- Portfolio, Holding and Trade writes go through one command module
  (`src/lib/commands/wealth.ts`) shared by the server actions, offline
  sync and CSV import (ADR 0003). Cost basis is still worked out from the
  Trades on each view. Changing a Holding's ticker to one already in the
  Portfolio now shows "already in this portfolio" instead of failing (also
  when two saves race), an imported ticker is upper-cased so "vas.ax"
  lands on the existing VAS.AX Holding, an
  offline Holding edit is checked against the Portfolio it was made under,
  and the market price looked up after a new Trade no longer makes a
  queued offline edit of that Trade look stale (#392).
- **One Reminder schedule (#387).** The scheduler, the Reminder health
  card and Settings' household Reminder health now read one pure schedule
  (`src/lib/notifications/reminderSchedule.ts`) built on the Due policy, in
  place of three copied scheduler loops and a separate health rule. Days
  count in the household's timezone. The sent-Reminder log stores the Due
  entry date each Reminder was for, and only rows for the current date
  count, so moving a date resets its Reminders without anything clearing
  the log (ADR 0003). After the upgrade, a one-off backfill dates existing
  rows still inside their threshold's window, so nothing already sent goes
  out again; older rows stay as history. Behaviour changes that come with
  it: a manual-renewal Contract with a notice period now gets end-date
  Reminders once its notice deadline has passed; an auto-renewing
  Contract's end date never reminds; a catch-up Reminder (several
  thresholds crossed at once) is now the only one for the thresholds it
  passed over, where the next checks used to send each of those too; a
  record that Needs review shows its Reminders as on hold; and a failed
  Reminder for a date that has since moved, or that a later threshold's
  Reminder replaced, no longer shows as a Housekeeping item. Email counts
  as a Reminder channel only when someone has reminder emails turned on.
  "Send test reminder" previews the Reminder that would really go next and
  when, and says plainly when none will.

- **Simpler dashboard: what needs doing comes first (#356, #357).** The 11
  stat cards and the Documents block are gone. Under the heading is one line
  with the number of active contracts, warranties and the estimated monthly
  spend, each linking to its list, and then Needs attention, split in two:
  - **Due**: contracts, warranties and vehicles with a date in the next 30
    days or already passed, overdue first and then soonest. The soonest real
    deadline is always the first row; setup and tidying items no longer sort
    above it.
  - **Housekeeping**: documents waiting in the Inbox, records missing key
    details, contracts with a cost but no billing frequency, unconfirmed
    auto-filled details, failed reminders and the "reminders aren't
    configured" prompt. Each only appears when there's something to do.

  Rows no longer offer "Upload document" as their main action; a missing
  document is a small "No document" badge instead. Expiring contracts offer
  "Renew or cancel", which opens the contract with its renew and cancel
  options, rather than "Renew policy" opening the edit form. An expiring
  warranty has no action button, since there's nothing to do but know.

### Removed

- **MCP and Assistant Contract day-count fields (#394, breaking for MCP
  clients).** `daysUntilEnd`, `cancelBy`, `daysUntilCancelBy` and
  `daysUntilDeadline` are gone from every Contract tool, with no
  deprecation period; read the `due` entries and `state` instead.
- `src/lib/contractTiming.ts`: Contracts use the Due policy (#394).
- The mobile navigation drawer (`MobileNavDrawer`), its menu button and
  its left-edge swipe; the bottom bar's More sheet replaces it (#407).
- Search's "Missing reminder" and "Missing link" filters. A blank Reminder
  threshold means the household default and linking is optional, so
  neither was a real gap (#395).
- **Snyk CI checks.** The Snyk Security workflow (Open Source, Code and
  Container scans) and its `.snyk` policy file are gone. Docker Scout stays
  as the container scan that blocks on critical and high CVEs, and CodeQL
  still covers code scanning.

### Fixed

- **Contract and Warranty edit forms no longer offer Properties and Vehicles
  in Trash (#489).** The Linked to picker lists only live records, as the
  new-record forms already did, plus the record's current link if it is in
  Trash, shown as "(in Trash)" so saving doesn't unlink it. Archived records
  stay selectable. The "(in Trash)" wording now lives in one place
  (`src/lib/trashWording.ts`), shared with the Inventory item edit form.

- **Standalone shell: deleting a Document moves it to Trash with an Undo
  (#455).** Delete no longer asks first and removes the file at once. The
  Document goes to Trash with an Undo (several deletes keep several Undos),
  and its file is deleted only when the Trash entry is purged, together with
  its row. Entries stay in Trash for 30 days; deleting a record also puts its
  Documents in Trash for 30 days, and its confirm says so. Purging runs at
  launch, at most 20 entries at a time, and distrusts the device clock: it
  does nothing if the clock is more than a day behind the newest saved
  timestamp, and a clock that jumped ahead can't expire anything newer than
  that. A file that can't be deleted keeps its row for the next launch.
  Deleting the latest version now makes the previous version the latest
  again instead of hiding the whole Document, a version in Trash in the
  middle of a chain no longer splits it, and a new version is filed on top
  of the newest one, in Trash or not. Undo won't restore a Document whose
  record was deleted. Privacy: standalone backups still include Documents
  in Trash, with their files, so a restore from a backup can bring them
  back; they leave backups when purged. The latest version is worked out
  from the version chain, so backups from earlier builds import cleanly and
  Documents they had hidden show again. No schema change.

- **An Inventory item in Trash can't be edited (#446).** Saving an edit form
  left open while the item was moved to Trash, or replaying an offline edit
  to it, now fails with "Item not found." instead of changing the trashed
  item. Updates go through a new Inventory record command
  (`src/lib/commands/inventory.ts`) with the same Trash rule and stale-edit
  check as the other modules. A new warranty link must be to a Warranty that
  isn't in Trash; a link the item already has is kept.
- **Contracts and Warranties can't be linked to a Property or Vehicle in
  Trash (#447).** The link check now runs inside the Contract and Product
  commands, in the write's transaction, so every caller gets it: the forms,
  import, the Assistant and offline sync replays, which skipped it before.
  A link the record already has is kept when the rest of it is edited, even
  if that Property or Vehicle has since gone to Trash, and the Assistant's
  update proposals follow the same rule. A refused link on an edit form
  keeps what was entered. An offline edit that's both stale and links a
  trashed record is reported as stale.
- **Day counts a day short on servers west of UTC (#394).** `daysUntil`
  read stored dates (UTC midnight) in the server's local time, so MCP and
  the Assistant's warranty and vehicle day counts came out a day short west
  of UTC. It now reads the date's UTC day and counts from the household's
  day. `contractTiming`, which had the same bug, is removed: Contracts use
  the Due policy.
- **Wealth: net worth adds up, and crypto is priced from CoinGecko (#404).**
  The Wealth page shows the total above a plain list of every part of it
  (shares/ETFs/crypto, Property, Items), so the figures always sum to the
  total; Items were counted but had no tile. Anything left out (a holding
  with no price or exchange rate, or a portfolio, property or item with no
  exchange rate) is named in a note under it.
  - Crypto routing is keyed on the Holding's asset class (falling back to an
    exchange of CRYPTO) in one `isCryptoHolding` helper, used by live
    prices, price history, the Trade-date market-close backfill and the
    Trade form's close hint. Before, a CRYPTO "BTC" with a blank exchange
    went to Yahoo, where BTC is an ETF, and showed USD 35.89 at -99.9%.
  - CoinGecko looks a ticker up as a coin ID and as a symbol and takes the
    coin with the larger market cap (`ids=dot` alone is an obscure "Dot", not
    Polkadot), then remembers which lookup won. Misses and rate limits are
    cached for the price TTL, keeping the last good price until it is a day
    old (counted from when it was fetched, not from the last failed retry).
  - Crypto prices are cached under their own key, so a BTC ETF and BTC the
    coin are priced separately; a price cached from the wrong feed is never
    used, and stored Yahoo history and market closes aren't shown for crypto.
    The scheduled price refresh deletes CoinGecko rows cached before this
    under the bare ticker.
  - CSV import creates a crypto Holding only when the generic format's Asset
    Class or Exchange column says so. The ticker alone isn't enough: BTC,
    ETH, SOL and others are also listed ETFs and shares.
  - Cost basis converts each BUY from its own currency into the
    portfolio's (the Trade's AUD rate when entered, else today's rate, which
    the Holding page then notes), and gain/loss converts the price too.
    SELL, SPLIT and DIVIDEND Trades don't need a rate. A holding with no
    price shows "No price", one missing a rate "No exchange rate"; neither
    is counted or given a gain/loss. A portfolio's cost, value and gain/loss
    tiles all cover the counted holdings, with the cost of any left out
    shown under the cost. A holding card priced in another currency also
    shows its value in the portfolio's. The Trade form's rate field is now
    labelled "AUD per 1 unit of trade currency", and its "Use" market close
    also sets the Trade's currency to the quote currency.
- **Layout at phone and 1280px widths (#403).** Filenames no longer squeeze
  to a few characters in the document lists (contract, product, and the
  item/home/vehicle/rental-statement/trip-segment siblings): below `sm` the
  filename gets its own line with the size/date metadata under it. Inbox
  rows no longer slide under the type select, and long sender addresses
  wrap. The document-type and contract-list filter selects fill their
  wrappers again, so the chevron sits on the control instead of floating at
  the card edge. Holding-card and spend-tile amounts wrap inside their boxes
  instead of overflowing — the currency code joins the amount with a
  no-break space, making it one unbreakable word — and the financial-year
  actuals table separates its amount columns. The preferences grid is two
  columns so the longest date-format label shows whole, and contract cards
  keep even heights with a two-line category slot and a one-line price.
- **Assistant updates change only the fields they name (#420).** Updating a
  Contract or Warranty through the Assistant used to parse the change as a
  full record, so fields it didn't mention fell back to their defaults: a
  cost-only change unticked tax-deductible and reactivated a cancelled
  Contract. Update proposals now carry only the named fields, the
  confirmation card lists exactly those (under the record's current name),
  and the write is a partial patch. An end date before the saved start date
  is refused when the proposal is made, not only on confirm. Create
  proposals are unchanged. The card also shows dates as calendar dates and a
  linked Property or Vehicle by name, and the Assistant can no longer link a
  record to a Property or Vehicle while that module is off.
- **Due labels and dates follow your date format, and stay on their day
  (#422).** Badges and banners such as "Cancel by 4 Nov" now read in the
  Date format chosen in Settings → Preferences ("Cancel by Nov 4" for
  MM/DD/YYYY, "Cancel by 2026-11-04" for YYYY-MM-DD) on the lists,
  dashboard, Needs attention, Upcoming, detail pages and the Assistant's
  confirmation card. The Due policy now returns each label as a key and its
  parameters, and the screen formats it; its plain labels, and the shared
  Due cases, are unchanged. Calendar dates (end dates, expiries, purchase
  dates and so on) are stored at UTC midnight and now always read as that
  day: on a server or browser west of UTC, a 1 Dec end date could show as
  30 Nov. The same goes for the financial-year totals and the Spend
  timeline's month and year bars. Dates are built from one English month
  table rather than the runtime's locale data, so the server and the
  browser always render the same text, badges and date fields agree
  ("Sep", never "Sept"), month names stay English on Upcoming whatever the
  Region, and day counts are plain digits. Moments in time, such as when a
  document was uploaded or a Reminder sent, show in your own timezone.
  Preferences' timezone now starts with "Household default"; a member who
  never picked one (stored as "UTC", the old default) follows the
  household's timezone, and choosing UTC itself is now honoured.
- **Records in Trash stay read-only, and so does everything under them
  (#428).** An offline edit replayed after the record was trashed on another
  device could add a Service record to a Vehicle in Trash, or a segment to a
  Trip in Trash, and a Service record could be restored while its Vehicle
  was still in Trash. Now an edit to a Vehicle or Trip in Trash, and an add
  or edit under one, is refused as not found (offline sync lists it as a
  failed change), as Properties already were. Restoring a Service record,
  Maintenance record or Document while what it belongs to is still in Trash
  says "Restore the vehicle first." (or the trip, or the property), and a
  Document can't be added, or starred, under a record in Trash. Flight-status
  and flight-distance lookups skip segments of a Trip in Trash without
  calling AviationStack. The Trash check and the write can no longer be
  split by a move to Trash from another request: updates carry the rule in
  their guarded write, and creates, restores and Document writes check and
  write in one transaction (a refused Document's saved file is removed).
  Deleting, restoring and permanently deleting from Trash work as before.
  One shared rule in `src/lib/commands/shared.ts` now backs the Vehicle,
  Trip, Property, Wealth and Document commands and the Property/Vehicle
  link check.
- **Adding a Holding no longer hangs the app (#432).** Its price-history
  backfill wrote one row at a time from four parallel workers, and the
  database connection serialises every query, so other requests (session
  lookups included) timed out until it finished and the job processor
  logged "scheduled job processing failed" every 20s. History is now
  written in batches of 250 by a single writer that steps aside between
  batches, and fetched after the Holding page has been sent rather than
  while it renders, with a 15 s limit per Yahoo request. It reaches back up
  to 30 years, and fills in older prices when a Holding or Trade dates from
  before the history already stored; the chart says "Chart shows prices
  from …" when it starts after the first Trade. A job that hangs (a stalled
  S3 or SFTP upload) is now given up on before its lease ends and retried,
  so it no longer stops reminders, backups and other jobs; job-processor
  ticks no longer pile up behind a slow one; and a job that loses its lease
  on its last attempt is marked failed instead of blocking its type.
- **SQLite settings (#432).** One database client per process, with a 1 s
  busy timeout on every connection. The new `SQLITE_JOURNAL_MODE` setting
  is `DELETE` by default and can be set to `WAL` for a database on a local
  disk; don't use WAL on a NAS share or a Windows folder under WSL2. Under
  WAL each backup also checkpoints the WAL file, and the container
  entrypoint fixes the owner of `app.db-wal`/`app.db-shm`. README's backup
  and restore notes now cover copying the data directory safely.
- Linking a Tenancy to a Contract that another Tenancy already uses now
  says so ("That contract is already linked to another tenancy.") instead
  of failing with a server error, and a Contract in Trash can't be linked.
  The Contract picker on the Rental tab no longer offers either (#390).
- **Read-only members no longer see write controls (#400).** A READONLY
  member was shown, and could open, every Add, Edit, Delete and Upload
  control, only for the save to fail. They now see every record, Document,
  Due status and Reminder health read-out without the controls that change
  them: the dashboard's Add and Upload and its Needs attention actions, the
  detail pages' Edit, ⋮ menu, banner actions and "Send test reminder", the
  Document star, delete and upload on every record type, the quick-add
  buttons for service records, maintenance, segments, rental agreements
  and statements, Wealth's holdings, trades and valuations, and the Inbox's
  classify fields, which show as plain text. Details still awaiting review
  show as plain text too, with Reminders on hold. Every create, edit and
  import page now redirects them to the record or its list. The dashboard
  says "You have read-only access." The server actions still enforce the
  role. The document extract endpoints, which only checked for a session,
  now refuse read-only members with a 403, as `/api/sync` does, so they
  can't spend the household's OCR or AI budget. Viewing a trip no longer
  refreshes flight status for them.
- **Clearing an optional field on an edit form clears it (#413).** A
  blanked field (an end date, rego expiry, cost, notes, Reminder days, a
  linked property) used to keep its old value even though the save said it
  worked, on every record type and in offline sync. Edit forms now clear
  every field they submit blank, and anything worked out from it (Due
  entries, Reminders, Missing key details) follows. A blank cost clears to
  nothing rather than 0. Changes that only touch some fields, like
  extraction review or status changes, still leave the others alone. A
  link the edit form can't list (a warranty in Trash, a home or vehicle
  whose module is off, an exchange outside the usual list) stays selected,
  so saving doesn't drop it. Offline edits queued before upgrading replay
  with this clearing too, which is safe: each carries the record's
  `updatedAt`, so one made against an older version is refused as stale.
- Offline sync reads a queued form the same way the online form does: a
  ticked "Tax deductible" box no longer fails the sync, and a blank
  currency, asset class, cost method or occupancy falls back to the same
  default as online (#413).
- Two offline edits of the same record synced at the same moment can no
  longer both be applied: the "changed elsewhere" check now happens in the
  write itself, so the second is refused (#413).
- Permanently deleting a Contract, Warranty or Vehicle now removes its
  files before clearing its Reminder history, so a failure there can't
  leave files on disk with nothing pointing at them (#413).
- On phones, the floating camera button and "Choose file" pill no longer
  cover rows and buttons on the Dashboard and Documents pages (#401). Both
  are gone: "Take photo" now sits in the page header next to Upload on the
  Dashboard and every Documents tab, and still saves the photo to the Inbox.
  Documents also gets an Upload button in its header. Read-only members see
  neither button, and `/import` sends them back to Documents.
- The Documents Filed tab no longer says "No undefined documents yet." when
  nothing is filed but the Inbox has documents.
- Permanently deleting a property (from Trash, or when its 30 days run
  out) now also removes its Rental statement files from disk; only the
  database rows were removed before (#396).
- **"Next reminder" never shows a past date (#381).** The Reminder health
  card picked the largest unsent threshold even when its day had gone by,
  so a contract added late could show a "Next reminder" weeks ago. It now
  shows the next day a Reminder will really go out, or "On the next check"
  when a catch-up is waiting.
- **Renewed rego, insurance and service dates get Reminders again (#382).**
  Editing a Vehicle's dates (and extraction review, and a Contract's notice
  period or renewal type) never cleared the sent-Reminder log, so a renewed
  rego stayed silent. The log is now keyed by date, so a new date always
  starts fresh; Vehicles already stuck start working after the upgrade.
- **Notice periods now count.** A contract's notice period was collected
  but ignored, so reminders counted down to the end date — after the last
  day to cancel had already passed. For contracts with a notice period
  (other than fixed-term ones), reminders, the badge ("10d to give
  notice"), the expiry banner, the contract list and its "expiring" filter,
  dashboard counts, Needs attention, Upcoming and the iCal feed now work
  from the last day to give notice. Webhook payloads add `cancelBy` and
  `noticePeriodDays`; MCP and assistant contract data add `cancelBy`,
  `daysUntilCancelBy` and `daysUntilDeadline`, and MCP `upcoming_renewals`
  uses the deadline (#351, part 1 — auto-renew roll-forward follows with
  #353).
- Reminder emails described vehicle registration, insurance and service
  dates as contracts (#352).
- Signing in now returns you to the page that asked you to, limited to
  same-origin paths (#341).
- Escape closes the dashboard Add picker and focus is restored (#342).
- The app icon, service worker and map marker images load without a
  session (#343).
- Passkey sign-in is only offered when a passkey is registered (#344).
- The onboarding modules step can be completed without enabling a module
  (#345).
- "Look up product info" is hidden when barcode lookup is disabled (#349).
- The property map showed no tiles: CARTO now requires a key, so the
  default is OpenStreetMap (#338).
- Document delete confirmations said "This can't be undone" although
  documents go to Trash (#371).


## [0.19.2] - 2026-10-23

### Security

- **Dependency vulnerability sweep.** `npm audit` drops from 38 findings
  (6 critical, 19 high) to 3 low-severity entries in production
  dependencies (#340):
  - `next` 16.3.3 → 16.4.2: critical RCE in `next/og` `ImageResponse`,
    SSRF in Image Optimization, cache poisoning, and a further critical
    advisory against 16.0.0–16.4.0 that now blocks `next build`.
  - `nodemailer` 9 → 10: quadratic-time DoS in address parsing and a DNS
    cache cross-tenant credential leak.
  - `@capacitor/android` → 8.5.3: remote content could load at the app
    origin via the internal HTTP proxy path.
  - `yahoo-finance2` 3 → 4: drops the bundled `zod` 3, which carries a
    high-severity resource-exhaustion advisory with no fixed 3.x release.
  - `zod` → 4.6.7, `qs` → 6.16.1, `body-parser` → 2.4.0, `ip-address` →
    10.7.4, `@xmldom/xmldom` → 0.9.12, plus updated overrides for `hono`,
    `fast-uri`, `sharp`, `mysql2`, `proxy-addr`, `uuid`,
    `brace-expansion` and `source-map-js`.
  - `@modelcontextprotocol/sdk`, `prisma`, `@serwist/next` and
    `@libsql/client` brought up to date within their ranges.
  - Dev tooling: `vitest` 3 → 5 (critical prototype-pollution RCE in
    `tinypool`).
  - Docker image: base image repinned to Node 26.12.1 (`node:26-alpine`),
    fixing a critical out-of-bounds write and a high-severity TLS
    certificate host-mismatch validation issue in Node 26.8.1.

  The remaining low-severity entries come from `@simplewebauthn/server`
  9.x and don't apply to Hearth's passkey setup (no attestation is
  verified); the upgrade is tracked in #376.

## [0.19.1] - 2026-08-30

### Changed

- **In-app feedback simplified to a direct link.** The GitHub-API-backed
  feedback form (server action posting issues via a PAT) is replaced by a
  "Report a bug or suggest an enhancement" button on the Help page linking
  straight to GitHub's own bug/enhancement template chooser — no token, no
  server-side GitHub API call, and no admin configuration required.
  `GITHUB_FEEDBACK_TOKEN`/`GITHUB_FEEDBACK_REPOSITORY` and the feedback
  rate-limit rule are removed.

### Fixed

- **Warranty-to-property linking was undiscoverable when there was nothing
  to link to.** The Property picker on the warranty form was silently
  hidden whenever the household had zero properties, or the Property
  module was disabled, with no indication linking was even possible — it
  now shows an inline hint pointing to adding a property or enabling the
  module in each case (#239).

## [0.19.0] - 2026-08-29

### Added

- **Inventory items can link to a warranty product directly**, via a real
  foreign key (not a free-text ID) with a picker in the item form; a
  warranted product's detail page shows every inventory item registered
  against it (#241).
- **Field-level extraction review.** The one-click "Confirm details" action
  is replaced by a per-field editable view (value, source, confidence)
  whenever a document has pending extraction fields — a manual correction
  already made is never clobbered by re-confirming — falling back to the
  old one-click confirm for documents with no field-level rows (#331).
- **Import and Inbox review rows can link a filed contract/product to a
  home or vehicle at review time**, not only afterward via Edit (#327).
- **Completeness filters (missing date/reminder/identifier) now cover
  Vehicles and Inventory items**, with two new "missing info" dashboard
  stat cards linking into a narrower, non-noisy combined signal, and
  search results explaining why a record matched a filter (#328).

### Changed

- **Terminology.** Contracts/Products nav, headings, and page titles now
  read "Policies & contracts" / "Purchases & warranties"; Global Search
  recognizes both the old ("contract", "warranty") and new ("policy",
  "purchase") generic terms as "show me that whole section" (#332,
  supersedes #174).

### Fixed

- **`giflib`'s `CVE-2026-26740` (HIGH) actually resolved in the built
  image**, not just suppressed at the CI gate. The `only-fixed` Docker Scout
  exception added for this CVE in 0.18.0 (#256) turned out not to work:
  Scout still reports a fixed version exists upstream (`5.2.2-r2`), so
  `only-fixed` didn't exclude it — the gate kept failing on every build
  (#336). Alpine's `v3.24` stable repo still hasn't backported the fix as of
  2026-08-29, so the `Dockerfile` now pins `giflib` to `5.2.2-r2` from
  Alpine's `edge/main` repo specifically (soname-compatible with the
  `leptonica`/tesseract-ocr dependency that actually links it), alongside a
  routine base-image digest bump. Verified with a local `docker scout cves`
  scan: 0 critical/high/medium/low findings.
- **A contract card's swipe-to-delete action could be untappable on
  mobile.** The revealed delete button sat in normal document flow with no
  stacking context of its own, so for any card scrolled to where it visually
  overlapped the persistent bottom nav / upload FAB (both `fixed` at
  `z-30`), taps landed on the FAB instead — `SwipeableListItem` now lifts
  the row to `z-40` while swiped open.
- **E2E suite reliability**: Global Search's sidebar button opens its dialog
  via a client-only event listener that isn't wired up until React
  hydrates, so a test click landing right after navigation could silently
  no-op and time out waiting for the search input — the four affected specs
  now retry the click until the dialog actually opens. Also fixed a
  malformed hand-built PDF fixture (`30-camera-inbox-review.spec.ts`) with
  an invalid `endstream`/`endobj` boundary, and — the actual reason that
  spec's field-extraction assertions always saw an empty string —
  `e2e.yml` never installed `poppler-utils`/`tesseract-ocr` on the bare
  `ubuntu-latest` runner it runs `next dev` on, so every call into
  `textExtraction.ts`'s pdftotext/tesseract pipeline silently failed
  (by design — a missing binary must never block saving a document, so
  every failure mode there already collapsed to `""` rather than
  throwing). Those binaries are otherwise only installed inside the
  production Dockerfile's image, which this job never builds.

## [0.18.0] - 2026-08-27

### Added

- **Trash.** Deleting a contract, product, vehicle, property, trip, or
  inventory item now archives it to Settings → Trash with a 30-day retention
  window instead of deleting permanently, with restore and
  permanently-delete actions. Soft-deleted records are excluded from every
  surface — lists, detail pages, dashboard, the reminder scheduler, exports,
  calendar/iCal, global search, the MCP server's read-only tools, and the AI
  Assistant's chat tools (#287).
- **Configurable Wealth cost-basis method.** Each portfolio can now use FIFO
  (default) or average cost; cost basis is still computed from trade history
  on each view rather than stored (#275, #284, #301).
- **Household reminder delivery-health summary** in Settings, surfacing
  recent notification delivery status per channel (#292).
- **"Last changed by" attribution** on contracts, products, vehicles,
  properties, trips, and inventory items, including edits made through
  offline sync (#286).
- **Quick-create a pre-linked contract** directly from a property or vehicle
  detail page (#293).
- **Camera-first capture** from the mobile upload FAB (#299).
- **Upcoming view.** Calendar is now an "Upcoming" view with 30/60/90-day
  horizons (#288).
- **Optional AI egress-proxy support.** Document extraction and the chat
  Assistant's outbound calls to a configured AI provider can now be routed
  through [Pipelock](https://github.com/luckyPipewrench/pipelock), a local
  agent-firewall proxy that inspects traffic for secret exfiltration, SSRF,
  and prompt injection — a network-level complement to the existing
  prompt-level hardening. Opt-in via `AI_EGRESS_PROXY_URL` (#218, #219).
- **Dual-mode mobile apps.** The packaged iOS/Android apps can now run
  standalone — native SQLite-backed local storage, no server required — or
  connected to a self-hosted Hearth server, covering records, documents,
  search, Wealth, rentals, reminders, backups, and settings in both modes
  (#148, #214).
- **Durable, database-leased background job runner.** Reminders, backups,
  email ingestion, price refresh, and OCR now all run through one queue with
  atomic per-type dedup (a unique constraint claim, not a check-then-act
  race) and a lease that lets any instance pick up a stalled job — replacing
  four separate `cron.schedule()` registrations whose schedules were baked
  in at boot and couldn't pick up a Settings change without a restart.
  `/api/cron` now enqueues onto the same queue instead of running reminder
  checks directly (#250, #308).
- **Bounded Documents/Inbox browsing.** The Documents and Inbox pages now
  paginate instead of loading every row across all 9 document tables, inbox
  duplicate-hash lookups are batched into one query per table instead of one
  per row, and new indexes cover every high-frequency owner/date/status
  filter (#252).

### Changed

- **Document storage consolidated behind a shared `DocumentStore`.** All 9
  document kinds (contracts, products, trips, home, vehicles, rental
  statements, inventory, inbox, trades) now go through one class instead of
  9 near-duplicate save/read/delete implementations, with a reconciliation
  pass that flags orphaned files and DB rows pointing at missing files
  instead of failing silently (#251).
- **PDF and CSV exports now stream** instead of buffering the full result in
  memory before sending it.
- **Terminology unified** across the nav, dashboard, and module labels
  (#289).
- **Household-wide record visibility is now disclosed** at capture time and
  on record detail pages, rather than being implicit (#285).
- **Member-management roles are now explained** at assignment and removal
  time (#291).
- **The Docker Scout CI gate no longer blocks on `CVE-2026-26740`**
  (`giflib`, from the `node:26-alpine` base image), since Alpine has not
  shipped a fix and no `package.json` override can reach a base-image
  package — the finding is now an acknowledged exception rather than a
  perpetual red build (#256).

### Fixed

- **`/api/sync` could create duplicate records on a replayed or concurrent
  request** — offline devices replaying a queued operation after
  reconnecting, or two tabs syncing at once, could each create their own
  copy of the same record. Each operation now claims an idempotency receipt
  (a unique-constrained insert, not a check-then-act query) before it runs,
  so a retry of an already-applied operation is a no-op (#249).
- **A wrong-owned database file wasn't auto-repaired** — the startup
  ownership check only inspected the data directory's own uid, so a
  correctly-owned directory with a wrong-owned `app.db` inside it (e.g. from
  a `docker cp` done as root, or a restored backup) skipped the repair
  entirely and surfaced a raw Prisma stack trace instead of the actionable
  error the directory case already gave (#223, #224).
- **Expiry badges wrapped onto two lines**, and long unbreakable content
  (e.g. a long contract title in the dashboard's Needs Attention queue)
  could inflate the whole page shell past the viewport, on mobile.
- **Needs Attention row titles truncated unreadably** on mobile — the badge
  and action buttons competed with the title for the same line.
- **WCAG contrast, region/locale, and color-only auto-fill signaling**
  fixes; auto-filled fields now pair color with text and an "Auto" badge
  (#290, #295, #302).
- **Dashboard spend notice, list summary chips, and search
  accessibility/coverage bugs** (#294, #296, #300, #303, #305, #306).
- **The bulk-import review gate and an extraction-overwrite bug** where
  re-scanning a document silently discarded a user's prior correction
  (#284, #301).
- **Destructive confirm dialogs lacked a focus trap.** Added a shared
  focus-trap `Dialog` primitive, used by every destructive-confirm dialog
  (#297, #298).
- **Seven high-severity CVEs in transitive dependencies.** `mailparser` moves to
  3.9.16, which pins `html-to-text` 10.0.1 and so pulls `deepmerge-ts` off the
  vulnerable 7.1.5 (uncontrolled recursion) onto 8.0.2 — this one is reachable
  with attacker-controlled input, since `simpleParser` runs `html-to-text` over
  incoming email bodies on the ingestion path. `browserslist` is pinned to
  ^4.28.8 (prototype pollution, unthrottled allocation) and `fast-uri` to
  ^3.1.6 (four URL-parsing CVEs) — note the previous `fast-uri` override pinned
  the exact version that later became vulnerable, so it's now a range. Prisma
  pulls a second copy of `deepmerge-ts` through `@prisma/config`, which depends
  on exactly 7.1.5; a scoped override lifts that path to 8.0.2 as well, since
  the advisory is only fixed in 8.x and no current Prisma release has moved off
  7.1.5.
- **Docker Scout flagged `nanoid` 3.3.17 (CVE-2026-67213)** — an infinite-loop
  denial of service, fixed upstream in 3.3.18. It reaches the image as a
  build-time transitive of `postcss` (via `@tailwindcss/postcss`), so it's
  pinned through the existing `overrides` block rather than a direct
  dependency bump. `postcss` accepts `^3.3.16`, so the pin needs no other
  change.
- **Invitation/password-reset email links pointed to `http://localhost:3000`
  when `APP_URL` wasn't set** (#227). Inviting a user now fails loudly with an
  actionable error instead of silently sending a broken link; a warning also
  shows in Settings next to SMTP config when `APP_URL` isn't configured.
- **Deleting a Wealth portfolio or holding orphaned its trade documents**
  (#233). `deletePortfolio`/`deleteHolding` (and the equivalent offline-sync
  handler) now clean up each trade's document directory before the Prisma
  cascade removes the DB rows, matching the pattern already used for
  contracts/vehicles/properties/trips.
- **No way to reach previous chats in Assistant on mobile** (#234). The
  thread list was a desktop-only sidebar (`hidden md:block`) with no mobile
  equivalent — added a "Chats" toggle that opens the thread list in a bottom
  sheet on small viewports.
- **Docker Scout CVEs in npm's own vendored dependencies** (#225). Chasing
  `npm install -g npm@latest` in the runtime image didn't reliably stay
  ahead of CVEs in npm's *own* bundled deps (tar, brace-expansion,
  ip-address, undici) — the runner image now strips the npm CLI entirely,
  since nothing at runtime needs it once `docker-entrypoint.sh` calls the
  local `prisma` binary directly instead of going through `npx`.
- **Inaccurate Contract field autofill for uploaded rental/lease agreements**
  (#228). Contract extraction only used generic invoice-shaped heuristics;
  it now also falls back to the lease-specific date/rent/tenant heuristics
  already used for Property rental agreements, filling in any fields the
  generic pass missed.

### Security

- **CSV/PDF exports could carry a formula-injection payload.** A cell value
  starting with `=`, `+`, `-`, `@`, tab, or CR is now prefixed with a single
  quote before being written to any CSV export, the standard mitigation
  against a cell executing as a formula when opened in Excel/Sheets/
  LibreOffice.
- **Defense-in-depth CSRF check for the REST API surface.** Server Actions
  (the app's primary write path) already get same-origin enforcement from
  Next.js itself; state-changing `/api/*` routes now get the equivalent via
  `src/proxy.ts`, rejecting a request whose `Origin` header names a
  different host than it was sent to.
- **A new Security log** (Settings → Security, admin-only) records
  auth-relevant events — failed and throttled sign-ins, password/role
  changes, two-factor disablement, and account removal — so the household
  has an audit trail beyond scattered console output.
- **AI usage is now capped per day, not just per 5-minute burst window**, on
  both document extraction and chat, bounding total daily third-party API
  load/spend even across many separate burst windows. The one extraction
  route that had no rate limit at all (re-extracting from an already-scanned
  inbox document) now has one too.

## [0.17.0] - 2026-08-04

### Added

- **In-app feedback** (#196). Authenticated household members can report a bug or
  suggest an enhancement from Help & FAQ; configured GitHub Project automation
  routes the resulting labeled issue into the review queue.
- **Docker Scout CVE scanning in CI** (#216). A new workflow builds the image on
  every push/PR to `main` and blocks on critical/high-severity findings,
  reusing the existing `DOCKERHUB_USERNAME`/`DOCKERHUB_TOKEN` secrets — no new
  configuration needed. Complements the existing Snyk container scan with
  Docker Hub-native findings and base-image update recommendations. Skipped
  entirely (same as Snyk) when the Docker Hub secrets aren't configured, so
  forks aren't left with a permanently red check.

### Security

- **LLM prompt-injection hardening** (#215). Document AI-extraction (BYOK cloud
  providers and the local Ollama fallback) now prefixes every extraction prompt
  with an explicit notice that the attached document/text is untrusted,
  user-supplied content to extract fields from, not instructions to follow.
  Extracted field values over 300 characters — well beyond what any legitimate
  title, date, amount, or name needs — are now dropped rather than passed to
  the review form. The household chat assistant's system prompt got the same
  treatment for tool results and record data. Chat writes were already gated
  behind an explicit user confirmation card before this, so this closes the
  content-manipulation gap rather than a write-authorization one.

## [0.16.0] - 2026-08-02

### Added

- **Copyable identifiers on detail pages** (#209, #210, #211). Policy
  numbers, serial numbers/barcodes, VIN and license plate, and flight/
  confirmation codes now have a copy-to-clipboard button, from one shared
  detail-field component reused across contracts, warranties, vehicles,
  and travel instead of duplicated per page. Module setup and Settings >
  Modules now also state that records are visible to the whole household,
  not just the person who added them.
- **Important flag, completeness filters, and search filter chips**
  (#205, #207, #208). Documents on a contract or product can be starred
  Important for quick retrieval later. The Contracts and Products list
  pages gained filter chips for Expiring soon, Expired, Needs review, and
  Missing document. Global search gained matching filter chips (plus
  Important), so a record can be found by state even without remembering
  its name.
- **Inbox duplicate detection and status filters** (#199, #206). Documents
  in the inbox are now tagged Needs classification, Needs review, Extraction
  failed, or Possible duplicate, with filter chips to jump straight to any
  of them. A likely duplicate (identical file content to something already
  filed) shows what it matches, with options to attach it as a new version,
  keep it as a separate document, or discard it. A contract's document list
  now groups re-uploads into a version history instead of listing them as
  unrelated files.
- **Never lose an upload** (#203). If a document can't be attached to a
  new contract or product for some reason, it's saved to the Documents
  inbox instead of silently disappearing, with a banner on the record
  pointing there. Global search now also finds documents still sitting in
  the inbox.
- **Reminder health** (#201). Contract, product, and vehicle detail pages
  show a Reminder health card — whether a reminder is enabled, the next
  reminder date, thresholds, delivery channel and status, last sent, last
  failure, and a "Send test reminder" action. The dashboard's needs-attention
  queue now also surfaces records with a failed reminder delivery.
- **Extraction confirmation** (#200). When a document scan auto-fills
  critical fields on a contract or product, saving without confirming them
  marks the record "Needs review" and holds its reminders until confirmed —
  either by checking "these look correct" on the form, or via a standalone
  "Confirm details" action on the detail page and dashboard.
- **Email ingestion** (#195). Configure an IMAP mailbox in Settings → System
  settings and forward or email a document to it — Hearth polls it on a
  schedule, guesses what type of document each attachment is (Contract,
  Product, or Inventory item) from the same heuristics already used for
  manual uploads, and drops it in the Documents inbox pre-classified for
  review. Nothing is ever filed without a human confirming it first;
  attachments are validated by content (not the claimed MIME type), same as
  every other upload path (#165).

## [0.15.0] - 2026-08-01

### Added

- **Dashboard is now a "needs attention" queue** (#170). The four separate
  expiring/expired card grids (contracts, warranties) plus the vehicle
  section are replaced by one urgency-sorted list, each row already carrying
  its next action (upload document / renew / mark cancelled) instead of
  leaving that to the reader. Stat cards link through to pre-filtered
  Contracts/Products lists rather than sitting inert.
- **Document inbox is a first-class workflow** (#171). `/documents` and
  `/documents/inbox` share an Inbox/Filed/All tab strip, so unfiled uploads
  read as one workflow instead of a side area reachable only via a small
  pill. Inbox rows also flag a contract missing its provider before you try
  to save it.
- **Mobile capture is a primary action** (#173). Documents is promoted into
  the primary bottom-nav slot (over Calendar), and a persistent one-tap
  upload FAB is reachable from any page — hidden on `/import` itself and on
  `/new`/`/edit` form routes, where it would otherwise cover the submit
  button.
- **Detail pages surface what needs doing** (#176). Contract and product
  detail pages show a status banner when the record is overdue or expiring
  within 30 days, with the renew/upload action already picked out.
- **Sparse lists get a summary and a real empty state** (#177). Contracts and
  Products list pages show an at-a-glance strip (expiring soon / expired /
  added this week), and the empty state offers "Add" and "Upload a document"
  actions instead of plain text.
- **Help & FAQ menu** (#191). A new `/help` page answers common questions
  (modules, invites, roles, AI extraction and privacy, notifications,
  backups, passkeys/TOTP, offline mode, troubleshooting), linked from the
  sidebar, mobile drawer, and bottom-nav "More" sheet next to Settings.

### Changed

- **Settings reorganized into user-facing categories** (#175). `/settings/app`
  is grouped into Notifications / AI and privacy / Advanced system settings;
  the `/settings/household` hub shows status summaries (member count, backup
  destination, webhook count, module count, notification status) instead of
  bare links; backup destination configuration is consolidated into
  `/settings/backups` rather than split across two pages.
- **Document extraction messaging is honest about confidence** (#172).
  Low-confidence results no longer contradict themselves; auto-filled fields
  are now visually distinguished as heuristic-matched (accent) vs
  AI-suggested (info), in both the contract form and the inbox review UI. A
  privacy notice now appears when a cloud AI provider is selected for
  extraction or the Assistant, naming which provider documents/data are sent
  to.

### Fixed

- **The dev-mode build-indicator badge no longer leaks into the app or its
  screenshots** (#178). It served no purpose in this UI and previously
  overlapped the sidebar account email in every published screenshot; it's
  now disabled at the Next.js config level rather than worked around per
  capture.

## [0.14.0] - 2026-07-31

### Breaking Changes

- **Existing iCal feed URLs stop working and must be regenerated** (#163).
  Feed tokens are now stored as a SHA-256 hash, so the plaintext values the
  migration found can't be converted and are cleared. Each user regenerates a
  feed from Settings; the new URL is shown once, at generation, and can't be
  displayed again.
- **Outstanding password-reset and invitation links are invalidated** by the
  same migration (#164) — those tokens are hashed now too. Affected users
  request a new link; the old ones expire within hours/days regardless.
- **Changing a password now signs out every session for that account**,
  including the one making the change (#168). That's the point: an attacker
  holding a stolen session is evicted. Users are redirected to /login with an
  explanation.
- **The Android app no longer connects over plain HTTP**, except to
  `localhost`, `*.local` and `*.home.arpa` (#166). Reaching a server by bare
  LAN IP over `http://` — e.g. `http://192.168.1.50:3000` — now fails, because
  Android's network security config can only allow-list domain suffixes, not
  IP ranges. Serve Hearth over HTTPS (a reverse proxy with a real certificate,
  a mesh VPN such as Tailscale, or a private CA imported from the connect
  screen), or reach it by an mDNS `.local` name. iOS already enforced this via
  App Transport Security. Android cloud backup and device-to-device transfer
  are also disabled now, so the stored server address, session cookie and any
  imported client certificate can't leave the device.

### Fixed

- **Household records are now genuinely household-wide** (#151). Several paths
  still enforced per-user ownership through `createdById`, so a member could
  see a record in the UI and then be refused when acting on it:
  - Editing or attaching a document to an inventory item created by another
    member returned "Item not found."
  - The calendar and the iCal feed only listed rows the viewing user had
    created, so each member saw a different, silently incomplete calendar.
  - Offline edits replayed through `/api/sync` were rejected for contracts,
    products, inventory items, properties, portfolios and holdings created by
    anyone else — the record synced fine for its creator and failed for
    everyone else.
  - Trade documents 404'd for members who didn't create the portfolio.

  `createdById` is retained on these rows purely as audit metadata and is no
  longer consulted for authorization. Chat threads remain private to their
  creator, unchanged.

- **The iCal feed was unreachable by actual calendar clients** (#163).
  `/api/ical` wasn't listed as a public path, so any request without a session
  — i.e. every calendar app — was redirected to `/login` instead of receiving
  the feed.

### Security

- **The container no longer runs as root** (#160). The app process runs as the
  unprivileged `node` user (uid 1000). The entrypoint still starts as root
  purely to adopt ownership of `/app/data` — earlier images ran everything as
  root, so an existing deployment's `./data` is root-owned on the host and
  would otherwise become unreadable on upgrade — then drops privileges with
  `su-exec` before running migrations or the server. That adoption is
  automatic and one-time; no action is needed on upgrade. Operators who prefer
  the container never to hold root can set `user: "1000:1000"` in
  `docker-compose.yml`, having first run `sudo chown -R 1000:1000 ./data`.
- **Base image and GitHub Actions are pinned by digest** (#160). `node:22-alpine`
  is now referenced by its multi-arch index digest, and all 12 workflow actions
  by commit SHA rather than a moving tag — whoever can move a tag can otherwise
  change what CI runs.
- **High-severity Snyk findings now block CI** (#160). Every step in the Snyk
  workflow carried `continue-on-error: true`, so it reported findings but could
  never fail. Dependency, code and container scans now gate on high severity;
  `monitor` and IaC steps stay non-blocking since they publish state rather
  than assert anything. The job is skipped entirely when `SNYK_TOKEN` isn't
  configured, so forks don't get a permanently red check.
- **Published images carry an SBOM and SLSA build provenance** (#160), via
  buildx's native attestations — inspect with
  `docker buildx imagetools inspect jaysbeekay/hearth:latest`.
- **Debug APKs are no longer published** (#160). A tagged build with no signing
  secrets configured used to fall back to attaching the *debug* APK to the
  public GitHub Release — an artifact signed with the universal Android debug
  key, which anyone can modify and re-sign, and built debuggable. Tagged builds
  without signing configured now fail loudly instead, and debug APKs are built
  only on manual `workflow_dispatch` runs.
- **Rate limiting, where there was none** (#155). Failed sign-ins, TOTP codes,
  recovery codes, password-reset requests and passkey challenge issuance are
  now throttled, along with the cost-bearing document-extraction and chat
  endpoints. Auth limits count failures only, keyed by account *and* client
  address, so guessing at one account can't lock out the household and a
  shared NAT egress doesn't either. In-memory and dependency-free: counters
  reset on restart and aren't shared across replicas, which is the right
  trade for a single-container deployment but is worth knowing.
- **Uploads are validated by content, not by the type the client claims**
  (#165). `file.type` is caller-controlled, and it decided whether a file was
  accepted, which extraction pipeline ran over it, and what Content-Type it
  was served back with. Leading bytes are now sniffed at both choke points —
  every `save*` in storage.ts and all eight extract routes. `/api/sync` also
  gained an aggregate body cap and a 200-operation limit; the per-file 15MB
  cap never bounded a request carrying many files.
- **Administrator-configurable outbound destinations are checked** (#167).
  Webhook, ntfy and Ollama URLs are validated before each request against the
  two things that are never legitimate from this app: a non-HTTP(S) scheme,
  and the cloud instance-metadata addresses (`169.254.169.254` and the
  equivalents for ECS, Alibaba, Oracle and AWS IPv6), including their
  IPv4-mapped IPv6 spellings in both dotted and hex form.

  Everything else is permitted, deliberately. Bare IP addresses and local
  hostnames are supported destinations, not suspicious ones —
  `http://192.168.1.50:8123`, `https://homeassistant.local:8123`,
  `http://ntfy:80`, `http://host.docker.internal:11434` and
  `http://localhost:11434` all work, as do link-local/APIPA and
  carrier-grade-NAT addresses. A hostname that doesn't resolve is also
  allowed through rather than refused: `.local` names need mDNS the runtime
  image doesn't have, and a service may simply be down when its webhook is
  saved. Operators with no local integrations can set
  `BLOCK_PRIVATE_NETWORK_TARGETS=true` to refuse local destinations too.
- **`importTrades` validated its input at compile time only** (#162). It took
  a `ParsedTrade[]` straight from the client with no runtime check, so NaN or
  Infinity units/prices reached the database and poisoned every downstream
  FIFO cost-basis calculation, and `type` was cast to an enum it was never
  checked against. It's now parsed with Zod, with finite-number and row-count
  limits. Chat history sent to the provider is capped at the most recent 60
  messages rather than the entire thread, and CSV imports are bounded at 5000
  rows.
- **Sessions are revalidated against the database on every read** (#168).
  Previously the role was copied into the JWT at sign-in and never revisited,
  so a demoted account kept admin rights — and a deleted account kept working
  entirely — until its token expired. A `sessionVersion` counter on User,
  bumped on password and role changes, invalidates outstanding tokens.
- Password-reset, invitation and iCal tokens are stored as SHA-256 hashes
  rather than in the clear, and are now 256-bit random values instead of
  UUIDs (#163, #164).
- Webhook signing secrets are encrypted at rest with `ENCRYPTION_KEY` (#164).
  Rows written before a key was configured keep working and are upgraded by a
  startup backfill once one is set.
- A missing `ENCRYPTION_KEY` now warns loudly at startup in production, and a
  malformed one fails fast at boot instead of at the first decrypt (#164).
- `NTFY_TOPIC` no longer defaults to `hearth-changeme-a1b2c3` in
  docker-compose (#164). Topics on the public ntfy.sh instance are
  world-readable, so a shared default meant anyone who guessed it received the
  household's reminders. Push stays off until a topic is set.
- The iCal feed sends `Cache-Control: no-store` and `Referrer-Policy:
  no-referrer`, keeping its token out of shared caches and Referer headers
  (#163).
- The unauthenticated redirect no longer copies the original query string onto
  `/login`, which had echoed bearer tokens into the login page's URL and
  history (#163).
- Added Content-Security-Policy (nonce-based, with `strict-dynamic`),
  `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`,
  `Permissions-Policy` and — on HTTPS requests only — HSTS to every response
  (#159). Served from `src/proxy.ts`, which now supplies its own
  unauthenticated redirect: NextAuth skips its `authorized` callback's redirect
  once a handler is present.
- First-run setup can be gated behind a new optional `SETUP_TOKEN` env var
  (#169). Until the first account exists, `/setup` is reachable by anyone who
  can reach the server, and whoever submits it first becomes the
  administrator; setting `SETUP_TOKEN` closes that window. The "no existing
  users" check also moved inside the write transaction, so two simultaneous
  requests can no longer both create an admin.
- `APP_URL` is now checked at startup and logs a warning in production when it
  isn't HTTPS (#166).
- Two published screenshots (`settings-totp-setup.png`,
  `settings-totp-codes.png`) exposed a scannable TOTP QR code, its manual
  secret, and eight recovery codes (#178). Both came from a throwaway
  scratch database, so nothing real was exposed, but they're regenerated
  with the QR, secret and codes all redacted, and without the development
  overlay that appeared on every screenshot in the set.

### Changed

- **One user-facing name per section** (#174). The warranties area called
  itself "Products" in its page title, heading and the Documents filter while
  the navigation said "Warranties"; it now says "Warranties" everywhere. The
  `/products` route, the Prisma model and the component names are unchanged —
  renaming those would break bookmarks and stored offline queues for no user
  benefit.
- **Date fields show the household's date format** (#174). A native date input
  is drawn by the platform and always uses the *browser's* locale, so a
  household set to DD/MM/YYYY still saw `07/29/2026` in every form while the
  rest of the app showed `29 Jul 2026`. Date fields now echo the chosen value
  underneath in the household's own format. The picker itself still follows
  the browser — that isn't something an attribute or CSS can change — but what
  you picked is no longer ambiguous.
- **Amounts show their currency code where a view can mix currencies** (#174).
  `Intl` already spells out non-local currencies, but the household's own
  currency collapsed to a bare `$`, which doesn't say which dollar it is. The
  Wealth pages and /spend — the views that can genuinely show several
  currencies at once — now render `AUD 1,234.50` rather than `$1,234.50`.
- Vercel no longer attempts to build this repository. `vercel.json` sets
  `git.deploymentEnabled: false`, and the README explains why serverless
  hosting isn't a target: the SQLite database, uploaded documents,
  `node-cron` schedulers and the `pdftotext`/`tesseract` extraction pipeline
  all need a long-lived process with its own disk. The deployment had been
  failing on every pull request — including ones that changed nothing but
  PNG files — which made the whole checks list easy to ignore.
- **`jaysbeekay/hearth:latest` on Docker Hub now only moves on a real
  release.** `docker-publish.yml` previously also ran on every push to
  `main` and tagged that build `latest`, so self-hosters pulling `:latest`
  got whatever had most recently merged — including in-progress or
  breaking work — rather than what a tagged version and its CHANGELOG
  entry actually describe. The workflow now runs only on a `vX.Y.Z` tag
  push (or a manual dispatch against one), tagging the image both `latest`
  and `vX.Y.Z` together.

- Setup screen's module checklist now lists Travel last, after Wealth, instead
  of first (#119). Also added a permanently-checked, disabled "Document
  management" row above the optional modules, clarifying that contract/
  warranty/document tracking is always included and isn't one of the
  toggleable modules — it isn't submitted as part of the form.

## [0.13.0] - 2026-07-30

### Breaking Changes

- **`Property.address` (a single free-text string) is replaced by structured
  `street`/`suburb`/`state`/`postcode`/`country` fields** (#128). Existing
  addresses are preserved by the migration — the full original text is
  copied into the new `street` field rather than parsed into the other
  parts, since address formats vary too much by country to split reliably.
  Re-pick a property's address via the autocomplete to populate the other
  fields precisely. Anything reading `property.address` directly (custom
  scripts, direct DB queries) will need to switch to the new fields or the
  new `formatPropertyAddress()` helper (`src/lib/utils.ts`).
- **AI document extraction and AI Assistant provider/API key/model are now
  household-wide settings, not per-user.** Previously each household member
  configured their own BYOK provider independently; now there is one shared
  configuration for the whole household, managed on System settings
  (`/settings/app`) by an admin, the same way SMTP/S3/Ollama/etc. already
  work. A migration copies any existing per-user configuration into the new
  household-wide setting (preferring an admin's config if more than one
  member had configured one) before dropping the now-unused `User` columns
  (`aiProvider`, `aiApiKeyEncrypted`, `aiModel`, `chatProvider`,
  `chatApiKeyEncrypted`, `chatModel`). Non-admin members can no longer
  configure their own provider/key — ask a household admin instead.
- **`INSURANCE` and `REGISTRATION` removed as vehicle item types** (#144) —
  redundant now that a vehicle can link directly to an insurance Contract
  (#143), with proper renewal/billing/reminder tracking. Existing
  `VehicleItem` rows of those two types are **automatically recoded to
  `OTHER`** by the migration, with the original type preserved as a
  `[Insurance]`/`[Registration]` prefix in the record's notes so nothing is
  silently relabeled without a trace. Any external tooling or exports that
  depended on those two type values will need to be updated.

### Added

- **Vehicles can now link to a Contract** (#143) — a new optional "Vehicle"
  field on the contract form (shown only when the Vehicles module is
  enabled and at least one vehicle exists), and a "Contracts & warranties
  linked to this vehicle" section on the vehicle detail page, mirroring the
  existing Property↔Contract linking (#114).
- A shared `BackLink` component, added to every "add a record" page that
  was missing a way back to the record/list it was launched from (#145):
  contracts/new, products/new, vehicles/new, vehicles/[id]/items/new,
  home/new, home/[id]/items/new, travel/new, and
  travel/[id]/segments/new.
- A warning next to the SMTP/ntfy/Ollama "Test connection" buttons in
  System settings clarifying they test the currently *saved* settings, not
  unsaved form edits (#122).
- A new **Household & System** page (`/settings/household`, admin-only)
  gathering every household-wide settings entry point (Manage household
  members, Database backups, Webhooks, Modules, System settings) in one
  place, separate from the personal Settings page.
- **Property occupancy status** (#129) — a new "Occupancy status" field
  (Owner-occupied / Rented / Vacant / Other) on the property form, settable
  at creation time instead of only discoverable via the separate rental
  tracking flow. Selecting "Rented" shows a prompt linking to rental
  tracking setup (or to the existing overview, if already set up) — this
  is additive and doesn't change how `isRented`/rental agreements work.
- **Local filesystem backup destination, and backups now use a single
  destination picker** (#137) — System settings now has one "Backup
  destination" dropdown (Local filesystem / S3-compatible storage / SFTP)
  instead of three independently-configurable sections; choosing a
  destination reveals only that destination's configuration fields, and
  only the chosen destination runs. OneDrive (also requested in #137)
  needs an OAuth-based upload flow and is deferred as a follow-up — #137
  stays open to track it.
- Preview/quick-view for product documents (#142) — previewable documents
  (images, PDFs) on a product's detail page now open in the same inline
  preview modal the Documents page already has, instead of only
  downloading/opening in a new tab. The shared modal was extracted into
  `src/components/DocumentPreviewModal.tsx` so both pages use one
  implementation.
- A worked ntfy.sh example in `docker-compose.yml`/README (#138): a
  concrete example topic with a note that public ntfy.sh topics are
  guessable and should be unguessable or token-protected, plus a
  commented-out self-hosted `binwiederhier/ntfy` service block.
- **Expiring invitation email for new household members** (#126) — with SMTP
  configured, adding a household member now sends a single-use invitation
  link (expires in 48 hours) instead of the admin choosing a password
  directly; the new member sets their own password on `/accept-invitation`.
  Without SMTP configured, admin-set passwords still work exactly as
  before. Reuses the existing password-reset token model with a new
  `purpose` field (`RESET`/`INVITE`) rather than a parallel table.
- **Optional "Sign in with GitHub"** (#116) — set `GITHUB_CLIENT_ID`/
  `GITHUB_CLIENT_SECRET` to show a GitHub sign-in button on the login page.
  Sign-up stays invite-only: a GitHub sign-in only succeeds for an email
  that already has an admin-invited Hearth account, matched by verified
  email — it never auto-creates an account. Existing TOTP/passkey
  second-factor and role model are unaffected, since GitHub sign-in is
  just a different way to establish the same session.

### Changed

- Property address is now entered as separate Street/Suburb/State/Postcode/
  Country fields instead of one free-text field (#128), still driven by the
  same OpenStreetMap autocomplete — picking a suggestion now populates all
  five fields. The Label field auto-fills from the suburb when left blank
  and a suggestion is picked (only if Label is still empty, so it never
  overwrites something you've already typed).
- The property map now loads tiles from CARTO's free basemap service
  instead of OpenStreetMap's own raw tile server, which its usage policy
  reserves for light/evaluation use rather than production embedding
  (#130). OpenStreetMap attribution is unchanged.
- Settings is now clearly split into two screens: the main Settings page
  (`/settings`) holds only settings that affect your own account —
  Profile, Notifications, Preferences, Security, iCal feed, Change
  password — while everything shared by the whole household lives on the
  new Household & System page and its sub-pages (#121).
- AI document extraction and AI Assistant settings moved from the personal
  Settings page to System settings (`/settings/app`), reflecting that
  they're now household-wide and admin-managed (see Breaking Changes
  above). Saving no longer requires re-entering the API key on every
  save — like every other secret in System settings, it's only
  overwritten when a new value is actually submitted.
- The AI document extraction and AI Assistant provider settings now show
  a persistent "Leave blank to use the default: `<model>`" hint under the
  Model field, instead of relying solely on a placeholder that disappears
  on focus and never confirms which model is actually in effect once
  saved (#123).
- Sidebar, mobile nav drawer, and bottom-nav "More" sheet now group nav
  items into "Modules" (Contracts, Warranties, plus enabled optional
  modules) and "Tools" (Documents, Assistant, Calendar, Spending)
  sections, with Dashboard standing alone above both (#125). The
  "Assistant" nav item is now hidden entirely for users who haven't
  configured an AI provider, instead of linking to a page that can't do
  anything (#135).
- Vehicle detail page: make/model/year/license plate moved out of an
  unlabeled subtitle above the page heading into the same labeled details
  card as Colour/VIN/Rego expiry/Insurance expiry (#146).
- `ContractForm`'s main field grid is now grouped under a "Contract /
  policy details" heading, matching the existing "Contact details
  (optional)" section directly below it (#133).
- Settings preferences and notification forms now surface a specific,
  visible error when a save fails, instead of silently discarding the
  whole submission on any single invalid field (#120). `FormMessage` now
  toasts on error as well as success, so an inline validation error (e.g.
  switching AI provider without an API key) is no longer easy to miss
  (#124).
- Product form: "Warranty end date" now auto-suggests 12 months after
  "Purchase date" when left blank, using the same auto-fill highlight
  styling as AI-extracted fields — only fills in if you haven't already
  entered your own warranty end date (#131).
- The dashboard's "Est. monthly spend" tile now shows a visible warning
  banner (not just a small `*` footnote) when contracts billed in a
  currency without a usable exchange rate are excluded from the total,
  and logs a server-side warning naming the affected currencies so it's
  diagnosable from logs (#132).

### Fixed

- **Contract, product, vehicle, travel, property, and wealth exports
  (CSV/PDF) only included records the current user personally created**,
  contradicting the app's household-wide data model — every other query
  for these entities has no such filter. A household member who didn't
  create the records they were exporting got a blank or near-empty file.
  Removed the filter from all 6 export routes (#140).
- Settings crashed with a raw, unhandled Prisma error if the signed-in
  user's account had been deleted elsewhere (JWT sessions don't
  re-validate against the database). Now redirects to `/login` instead
  (#141).
- Settings save actions for SMTP/ntfy/Ollama/barcode/S3/SFTP/schedule/
  flight-status had no error handling around their writes, so a
  misconfigured `ENCRYPTION_KEY` surfaced as a generic, unreadable Server
  Components error instead of a specific message (#118).
- Contracts' filter toolbar (search box, category/status selects, Filter
  button) used three different height rules and didn't visually line up.
  Standardized to one consistent height. The Products list toolbar had the
  identical mismatch and was fixed at the same time (#127).
- Barcode lookup failures (rate-limited, unreachable, not found) all
  looked identical — a silent no-op with no indication why. `lookupBarcode()`
  now returns a specific reason, surfaced as a specific message on the
  product form (#139). Keyless lookups already worked via UPCitemdb's
  rate-limited trial endpoint; this only improves diagnosability of
  failures, since the underlying "no API key required" behavior was
  already correct.

## [0.12.1] - 2026-07-29

### Fixed

- **The AI Assistant's own description text (Settings and the Assistant page
  header) still said it was strictly read-only** — stale since #68 shipped
  guarded write proposals. Updated both to describe the confirm-before-write
  behavior instead. Found during a routine screenshot-accuracy audit.
- Regenerated `docs/screenshots/settings-ai.png`, `spend.png`, and
  `assistant.png`, which were stale in ways beyond copy: `settings-ai.png`
  predated the current side-by-side desktop grid layout for the two AI
  cards, and `spend.png` still showed "Home"/"Home tax deductible" column
  headers from before the #114 rename.

## [0.12.0] - 2026-07-29

### Added

- **Contracts and Products (warranties) can now be linked directly to a
  Property** (#114) — a new optional Property field on both forms (shown
  only when the Property module is enabled), and a "Contracts & warranties
  linked to this property" section on the Property detail page listing
  everything linked to it. This is separate from the existing
  rental-agreement-to-contract link, which is specifically for the lease
  itself — a contract can now be tied to a property regardless of whether
  there's a rental agreement at all.

### Changed

- **The "Home" module is now labelled "Property"** throughout the UI (#114)
  — the underlying data model was already called `Property`
  (`prisma/schema.prisma`), so this just fixes the user-facing naming
  mismatch that was causing confusion. Updated: the module registry label,
  the property list page's heading ("Home" → "Properties"), the quick-add
  menu item, search result groups, the /spend table column header, the
  calendar event-type label, the documents type filter, and a few
  module-disabled API error messages. The `ModuleKey` enum value (`HOME`)
  and the `/home` route path are unchanged — renaming those would need a
  data migration and would break existing bookmarks for a purely cosmetic
  win, so that's left for a separate, explicit decision if ever wanted.

## [0.11.2] - 2026-07-29

### Added

- **A left-side navigation drawer, reachable by a left-edge swipe or a new
  menu button in the mobile top bar** (#112) — shows the full nav list
  (everything `Sidebar` shows on desktop, plus Settings) from any page, not
  just the bottom nav's 4 primary items or its "More" sheet. The edge-swipe
  only starts tracking a touch that begins within 24px of the screen's left
  edge and only opens past a deliberate drag threshold, so it can't be
  triggered from a mid-screen touch and doesn't collide with
  `SwipeableListItem`'s left-drag-to-reveal (opposite direction). Whether the
  OS's own back-gesture intercepts a touch in that same edge zone before this
  handler sees it depends on the platform/WebView and isn't verifiable
  without a real device — the visible menu button is the reliable fallback
  either way, and existing bottom-nav/tap navigation is unchanged.

### Fixed

- **The native app shell's pre-login "connect to your server" screen now
  matches the current design system's danger color** (#103) — its
  `--danger` token had drifted from `src/app/globals.css` after a rebrand
  pass updated one file and not the other. The web `/login` and `/setup`
  pages were already visually identical and needed no change.
- **Android: the on-screen keyboard now resizes the layout instead of
  panning/scrolling it** (#109) — added
  `android:windowSoftInputMode="adjustResize"` to `MainActivity`. Not
  verified against a real Android device/emulator in this environment.

### Closed

- **#91** (mobile-centric navigation) closed as substantially satisfied by
  the bottom-sheet overflow menu and touch-target work (#92), swipe-to-delete
  on contracts (#94), and this release's navigation drawer (#112).

## [0.11.1] - 2026-07-29

### Fixed

- **Mobile top bar and bottom nav now respect the device's safe-area insets**
  (#104, #105) — on Android edge-to-edge layouts they no longer overlap the
  status bar or get hidden behind the gesture bar, matching the pattern the
  "More" sheet already used.
- **The "← Back to contracts" link's arrow is now a properly flex-aligned
  icon** instead of a bare text glyph that could sit off-baseline (#110).

### Changed

- **The contract detail page's "Cancel"/"Reactivate" button is now labelled
  "Mark as cancelled"/"Mark as active"**, with a clearer confirmation message,
  so it reads unambiguously as a reversible status change rather than the
  permanent "Delete" action tucked in the overflow menu (#111).
- **The Dashboard's Documents section no longer shows "Uploaded this week"**
  (#107) — considered low-value clutter; "Needs review" and "Total documents"
  remain.
- **Dashboard stat tiles are now clickable** where there's a sensible
  destination (#106) — Active contracts, Est. monthly spend, Products
  tracked, Needs review, Total documents, and Vehicles needing attention all
  link through to the relevant filtered view. Tiles with no direct filter
  support (e.g. the 30-day-expiry counts) are left non-interactive rather
  than linking somewhere misleading.
- **The Dashboard's four contracts/warranties sub-sections are now grouped
  under a single "Contracts & Warranties" heading** (#108), matching the
  existing "Documents" section pattern.

## [0.11.0] - 2026-07-27

### Added

- **Records created while offline can now be edited or discarded before they
  sync** (#64). Contracts, Products, Vehicles, Travel, Home, and Inventory
  list pages now show a "Pending sync" card for anything created while
  offline — editing it updates the same queued entry in place instead of
  creating a duplicate, and discarding it removes the queued entry (and any
  staged files) entirely, with no server request ever sent. Wealth/portfolios
  doesn't have an equivalent list-client wrapper yet, so it's not covered by
  this pass.
- **The AI Assistant now streams its replies token-by-token** instead of
  waiting for the full answer (#67), across all five providers (Anthropic,
  OpenAI, Gemini, Ollama, OpenRouter) — each now parses its own streaming
  wire format (SSE or newline-delimited JSON) via a shared stream reader.
  Tool-calling rounds now also surface a brief "Checking …" status while a
  tool runs. Verified against each provider's documented wire format with
  synthetic fixtures, and end-to-end against a local mock streaming server;
  live testing against the real cloud providers wasn't possible in this
  environment (no outbound access/API keys), so keep an eye out for
  provider-specific streaming quirks in the wild.
- **The AI Assistant can now propose creating or updating a contract or
  product** (#68) — for Contracts and Products, the two always-on domains;
  Trips/Vehicles/Properties/Inventory aren't covered yet, but the same
  pattern (guarded `propose_*` tools + a confirm/cancel card) extends
  directly. A proposal never writes anything by itself: the model calls a
  `propose_create_*`/`propose_update_*` tool, which validates the fields
  against the same Zod schema the real form uses and returns them for
  display — the actual write only happens if the user explicitly confirms it
  in a card shown under the assistant's reply, via the same validated,
  `requireUser()`-gated action every form already uses. READONLY-role users
  never see these tools offered at all, and a write attempt is rejected even
  if one somehow reached them.
- **The overflow ("⋮") menu's mobile bottom-sheet redesign now extends to
  touch gestures** (#91 continued): contract cards on the Contracts list can
  be swiped left to reveal a quick Delete action (still routed through the
  same confirmation dialog used everywhere else) — a touch-only accelerator
  alongside the existing tap-through-to-detail-page path, not a replacement
  for it. Swipe-to-go-back wasn't added deliberately — modern mobile browsers
  already provide it natively, and a custom implementation would conflict
  with that. Other list pages don't have the swipe action yet; the pattern
  (`SwipeableListItem`) is reusable for them as a follow-up.

## [0.10.3] - 2026-07-27

### Added

- **The external MCP server (`/api/mcp`) now exposes products, trips, vehicles,
  properties, inventory, and net worth**, matching the breadth of read-only
  data the in-app AI Assistant already has — previously it only covered
  contracts. Six new tools: `list_products`, `list_trips`, `list_vehicles`,
  `list_properties`, `list_inventory_items`, and `net_worth`. Module-gated
  tools (everything but contracts/products) are only listed when the
  corresponding optional module (Travel, Vehicles, Home, Inventory, Wealth) is
  enabled for the household, mirroring the Assistant's behavior. Still
  strictly read-only — no new write capability.

### Changed

- The Assistant's chat tools and the MCP server's tools now share the same
  underlying Prisma query/serialization functions (`src/lib/domainQueries.ts`)
  instead of each re-deriving the same queries independently.

## [0.10.2] - 2026-07-27

### Changed

- **The overflow ("⋮") menu on detail pages (Contracts, Products, Vehicles,
  Inventory, Home, Travel) now opens as a full-width bottom sheet on mobile**
  instead of a small anchored dropdown, making its actions easier to hit with
  a thumb. Desktop keeps the existing dropdown. The menu's trigger button, and
  the mobile search/sign-out buttons in the top bar, were also enlarged to a
  44×44px minimum touch target.

## [0.10.1] - 2026-07-27

### Fixed

- **Pages required horizontal scrolling on mobile phone screens.** Two
  causes: the `/spend` page's "Actuals by financial year" table had no
  `overflow-x-auto` wrapper, and the detail-field grid used on Contracts,
  Products, Vehicles, Inventory, Home, Home rental, Travel, Wealth holdings,
  and Settings (Profile) didn't let a long unbroken value (a long email
  address, policy number, etc.) wrap or shrink, forcing the whole page wider
  than the screen. Both fixed; content now wraps or scrolls within its own
  container instead of the page.

## [0.10.0] - 2026-07-27

### Changed

- **Products now track Brand, Model, and Description separately**, matching
  how most retail invoices itemise a purchase. The previous single "Product
  name" field is now "Description" (e.g. "6kg Vented Dryer"); "Manufacturer"
  is now labelled "Brand"; and there's a new "Model" field (e.g. a model
  number/code). Existing products keep their data — the old name value
  becomes the new description. Search, exports, calendar/iCal feeds,
  warranty-reminder notifications, and the AI Assistant's product tool all
  updated to match.

## [0.9.1] - 2026-07-27

### Fixed

- **Spend and Wealth totals no longer silently sum different currencies as if
  they were the same currency.** The `/spend` page's summary tiles and
  monthly/yearly/category timelines, the dashboard's "Est. monthly spend"
  stat, and `getNetWorth()`'s share/property/inventory totals now convert
  amounts to a common currency using live exchange rates before aggregating,
  instead of adding raw numbers together (or, for the dashboard, silently
  excluding non-matching-currency contracts). Falls back to excluding an
  amount (with a small caveat note) only if a live rate genuinely can't be
  fetched.
- **Live equity price fetching for the Wealth module was silently broken** —
  `yahoo-finance2` v3 requires instantiating its default export
  (`new YahooFinance()`) rather than calling methods on it directly, so every
  price/historical-price request was failing and being swallowed by existing
  error handling. Fixed in `src/lib/prices.ts` (and used correctly in the new
  FX-rate module above).

Bump to 0.9.1.

### Added

- **Region setting** (Settings > Preferences) — a new per-user "Region" field
  controls number formatting conventions (decimal/thousands separators,
  currency symbol placement) throughout the app, independent of the existing
  date format, default currency, and timezone fields. This is a
  regionalisation-only change (part of #81); it does not add a language
  picker or translate any UI text — English strings are unchanged regardless
  of region. Defaults to the existing Australian convention, so behavior is
  unchanged for anyone who doesn't touch the new setting.

## [0.8.2] - 2026-07-25

### Fixed

- **Wealth module was scoped to whoever created each record, not the whole
  household** — a household member could only see the portfolios, holdings,
  and net worth they personally added, unlike every other module (Contracts,
  Trips, Vehicles, Home) which is already shared household-wide. Portfolios,
  holdings, trades, property valuations, and the `/spend` page's contract and
  home/vehicle spend totals are now visible and editable by every household
  member, matching the app's documented "household-wide, not per-user"
  data model.

## [0.8.1] - 2026-07-21

### Removed

- **Public demo mode**, added in 0.8.0. It was only ever intended for
  personal use running a sample instance on a personal website, not as a
  general self-hosting feature — since `DEMO_MODE` was a runtime toggle,
  anyone pulling the published Docker image could have turned it on
  themselves. Removed entirely rather than just left undocumented, so the
  capability doesn't exist in the image at all.

## [0.8.0] - 2026-07-21

### Added

- **AI chat assistant** — a new "Assistant" section where a household member
  can ask natural-language questions about their own contracts, warranties,
  trips, vehicles, home, inventory, and wealth, backed by their choice of
  Anthropic, OpenAI, Google Gemini, OpenRouter, or a local Ollama endpoint.
  It's read-only (it can look things up, but never creates, edits, or
  deletes anything) and uses its own independent BYOK provider/key/model
  settings, separate from the existing document-extraction AI settings.
- **Public demo mode** (`DEMO_MODE=true`) for running a separate, publicly
  reachable instance that lets visitors try the app with a single shared
  account (no signup) and realistic sample data, reset automatically every
  hour. Ships with its own `docker-compose.demo.yml` and a Caddy
  reverse-proxy example for running it alongside a real instance.

## [0.7.0] - 2026-07-15

### Added

- **Full offline support across every module** — offline entry, editing, and
  deletion now work for every household record type (previously only
  Contracts, Products, and Vehicles), including file/photo attachments
  staged locally and synced automatically on reconnect. Documents can also
  be explicitly downloaded for offline viewing (and deleted while offline),
  with a Settings panel to review and manage what's stored on-device.
- Conflict detection for offline edits — if a record changed elsewhere
  while you were editing it offline, the sync is flagged for review instead
  of silently overwriting the newer change.
- A unified Documents view across all modules, with search, filtering, and
  inline preview.
- Search now matches document content (extracted/OCR'd text), not just
  filenames and titles.
- AI-extraction confidence indicators and auto-filled-field highlighting
  when a document's fields are pre-filled.
- A first-run activation checklist and upload-first entry flow for new
  households.
- Document-count and last-updated metadata on list cards and detail pages.
- `PRIVACY.md`, documenting what data the app handles and exactly what each
  optional integration sends and where.
- CI now builds a signed Android App Bundle (`.aab`) for Play Store
  submission, alongside the existing debug/release APKs.

### Changed

- Warmer household color palette (new `info` token, warm-neutral retint).
- The Android and iOS app identifiers both changed to `com.hearth.app`
  (from `com.jaysbeekay.contracts`) for consistency between platforms.

### Fixed

- A corrupted iOS Xcode project reference that could crash project loading.
- A wrong `Certificate` import in the Android mTLS client-cert manager that
  broke compilation.
- Several moderate-severity transitive dependency vulnerabilities.

## [0.6.0] - 2026-07-11

### Added

- **Two-factor authentication (TOTP)** — optional authenticator-app-based 2FA,
  gated on `ENCRYPTION_KEY` being configured. Settings > Security walks through
  QR-code setup, confirms with a 6-digit code, and shows 8 one-time recovery
  codes for account recovery. Login prompts for a code (or a recovery code)
  after the password step when enabled.
- **Password reset via email** — "Forgot your password?" on the login page
  (shown only when SMTP is configured) sends a single-use, 1-hour link.
  Responses are identical whether or not the email matches an account, to
  avoid leaking which addresses have accounts.
- **Property address autocomplete + map** — property addresses now autocomplete
  against OpenStreetMap (via a server-side proxy), and the property detail page
  shows a Leaflet map when a location has been picked.
- **Link rental agreements to contracts** — a Rental-category contract can be
  linked to a property's rental agreement, surfacing tenant, lease dates, and
  rent on both records.
- **Ollama and OpenRouter as BYOK AI providers** — alongside Anthropic, Gemini,
  and OpenAI, for document field extraction. Ollama uses the existing
  system-wide connection instead of a per-user API key.
- **Read-only household role** — a third role (alongside Admin and Member)
  that can view all data but is blocked from creating, editing, or deleting
  records; admins manage member roles from Settings > Household members.
- **Yearly spend view + category breakdown** — the Spend page gains a
  Monthly/Yearly toggle and a per-category spend breakdown.
- **Currency dropdown** — currency fields across all forms are now a searchable
  dropdown of ~20 common currencies instead of free text.
- **Connection test buttons** — SMTP, ntfy, and Ollama settings each get a
  "test connection" button that reports success or failure inline.
- **Per-user preferences** — date format, default currency, and timezone are
  now configurable per user and applied throughout the app (lists, detail
  pages, exports).

### Changed

- Settings moved to the bottom of the sidebar, alongside sign-out.
- The `WARRANTY` contract category was removed from the "add contract" form
  (existing warranty contracts are unaffected).

### Fixed

- A blocked mutation (e.g. a read-only user attempting to save) no longer
  crashes to a raw browser error page — it now shows a friendly in-app message
  with a way back to the dashboard.

## [0.5.0] - 2026-07-05

### Added

- **Wealth module** — opt-in portfolio tracker and net worth dashboard. Track
  share, ETF, and crypto portfolios; add holdings and record buy/sell/split
  trades with attached documents. Live price feeds via Yahoo Finance (equities:
  ASX, NYSE, NASDAQ, LSE, TSX, etc.) and CoinGecko (crypto), cached with
  15-min/5-min TTLs and auto-refreshed every 15 minutes by a background cron.
  FIFO cost basis — BUY accumulates units and cost (including fees), SELL
  reduces proportionally, SPLIT adds units only — with unrealised gain/loss
  and gain% shown per holding and per portfolio.
- **CSV broker import** — upload a brokerage export and the app auto-detects
  CommSec, SelfWealth, Stake, or generic format, shows a preview of parsed
  rows, and imports on confirm. CommSec tickers get `.AX` suffix automatically;
  SelfWealth and Stake use the exchange/market field.
- **Net worth dashboard** — `/wealth` combines portfolio market value,
  property valuations (HOME module), and inventory items at purchase price
  (INVENTORY module) into a unified net worth figure with an inline SVG donut
  breakdown by asset class and a top-holdings grid.
- **Property valuations** — new section on each HOME property detail page to
  record estimated values (date, amount, currency, source, notes). An amber
  warning appears when no valuation exists or the latest is over 12 months old,
  and the most recent valuation feeds into the net worth calculation.
- **Wealth export** — download all portfolio trades as CSV or PDF from
  `/api/export/wealth`.

## [0.4.0] - 2026-07-04

### Added

- **Vehicles module** — track cars, motorbikes, and other vehicles with make,
  model, year, colour, licence plate, and VIN. Log service history, repairs,
  registration, roadworthy checks, insurance, and modifications against each
  vehicle with provider, date, cost, and attachable receipt/invoice. AI-assisted
  field extraction pre-fills record details from uploaded documents. Configurable
  expiry-date reminders for registration and insurance lapses — same
  threshold/channel system (email, ntfy, webhook) as contracts.
- **Offline write queue** — while offline, create and edit contracts, products,
  and vehicles; changes are queued in IndexedDB and replayed automatically
  via `/api/sync` when connectivity is restored. An amber/green sync strip
  shows queue status and lets you retry manually.
- **Android native wrapper** (`android/`) — thin Capacitor shell matching the
  iOS wrapper: server URL entry, camera permissions for barcode scanning, and
  full mTLS client-certificate support via a custom `BridgeWebViewClient`
  subclass that intercepts TLS challenges and responds with the imported PKCS12
  credential.

## [0.3.0] - 2026-07-03

### Added

- **Passkeys / WebAuthn** — register Face ID, Touch ID, or a security key as
  an alternative to your password from **Settings → Security**. Passkeys are
  per-user and opt-in; passwords continue to work as normal. Signing in with a
  passkey appears as a second button on the login page below the email/password
  form. Requires `APP_URL` to be set to the correct origin (its hostname
  becomes the WebAuthn Relying Party ID).
- **Offline read cache** — a service worker (via `@serwist/next`) caches
  navigation responses and RSC payloads using NetworkFirst strategies, so
  previously-visited pages are still browsable when your home server is
  unreachable. Each list page (contracts, products, travel, home) also
  persists the fetched data to IndexedDB on every successful load. When
  connectivity is lost an amber banner appears at the top of the screen and
  "Add" buttons are disabled until you reconnect.

## [0.2.1] - 2026-07-01

### Added

- **DB-backed application settings** — SMTP, ntfy push, Ollama, barcode
  lookup, S3/SFTP backup destinations, and cron schedules are now
  configurable from Settings > System in the admin UI, with no Docker
  restart required. Sensitive values (passwords, tokens, keys) are
  encrypted at rest with AES-256-GCM when `ENCRYPTION_KEY` is set.
  Environment variables remain as fallbacks for zero-migration upgrades.
- **Rental tracking** on Home properties — record rental agreements with
  weekly rent, tenant name, lease dates, and bond amount, then import
  monthly property-manager statements via file upload with AI-assisted
  extraction and automatic reconciliation against expected rent. Supports
  REIWA Form 1AA lease extraction.

## [0.2.0] - 2026-07-01

### Added

- **Opt-in module system** — admins choose which modules to enable at
  first-run setup and can toggle them on/off later from Settings > Modules.
  Nav items and all routes for disabled modules are hidden and redirect to
  the dashboard.
- **Travel module** — TripIt-style itinerary tracker with Flight, Lodging,
  and Activity segment types. Supports AI-assisted field extraction from
  uploaded confirmation documents (mirroring the existing Contract flow),
  manual entry, and per-segment document storage with authenticated download.
- **Home module** — property and maintenance/improvement/repair tracker.
  Track multiple properties with address, notes, and a full item history
  including provider, date, cost, and supporting documents. AI-assisted
  field extraction from uploaded invoices is supported.
- **Tax-deductible tracking** on home items — mark individual items as tax
  deductible and see a summary of tax-deductible spend broken down by AU
  financial year (1 Jul–30 Jun) on the Home list page.
- **Playwright e2e test suite** (28 tests) covering regression, module-toggle
  gating, Travel CRUD, upload security, and authorisation, running
  automatically on every push and pull request via GitHub Actions.

### Fixed

- Document upload body-size limits now consistently allow up to 15 MB across
  both Server Actions and API routes (previously the Server Action limit was
  1 MB, causing uploads over that size to hard-crash rather than show a
  friendly validation error).
- Heuristic field extraction: `findCost` no longer over-matches on the word
  "fee"; `findCompanyLine` skips lines containing dollar amounts or GST/total
  keywords so tax-summary lines are not mistaken for a company name.

## [0.1.0] - 2026-06-27

### Added

- Contract and product/warranty tracking with CRUD, list views, and expiry
  badges.
- Reminder notifications via email (SMTP) and push (ntfy) on configurable
  per-item thresholds, plus signed webhook delivery for integrations like
  Home Assistant or an MCP agent.
- Dashboard overview of upcoming expirations.
- Multi-user households with an admin setup flow and Auth.js-based
  authentication.
- Bring-your-own-key AI field extraction (Anthropic, Gemini, or OpenAI) to
  auto-fill contract/product details from an uploaded document; keys are
  encrypted at rest (AES-256-GCM).
- Barcode scanning for product entry.
- Read-only MCP server for querying contracts and products from an LLM.
- Encrypted offsite database backups to S3 and/or SFTP.
- Native iOS wrapper app (Capacitor) with mTLS client-certificate support.
- Self-hosting via Docker / docker-compose, with an nginx + mTLS
  access-lockdown guide.
