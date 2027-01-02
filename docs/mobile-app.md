# Phone app

[Back to the README](../README.md)

The iPhone and Android apps work in one of two modes, chosen when you first
open them:

- **Connected mode** opens your own Hearth server. It is free. Enter the
  address you open Hearth on; it must use HTTPS unless it is `localhost`, a
  `.local` or `.home.arpa` name, or a home network IP address such as
  `192.168.1.20`. For a home network IP address over `http://`, the app
  warns each time it starts that the traffic isn't encrypted.
  To leave that server later, tap **Change server or mode** on its sign-in
  page, in More, or in the account menu on a tablet. The app asks you to
  confirm, then shows its first screen. The address is kept, so you can connect
  again.
- **Standalone mode** ("Use on this device") keeps everything on the phone,
  with no server. It is a one-time purchase, which isn't available on Android
  yet.

Reminders come from one mode at a time. Opening a server stops the ones for
records on the phone, and starting standalone mode stops the server's. So does
connecting to a different server. Looking at the first screen changes nothing.
Switching back sets them again, if they were on. If the phone can't cancel
them, the switch still goes ahead, and the app tries again the next time it
starts.

The apps aren't in the App Store or Google Play yet. The Android APK is
attached to each [release](https://github.com/jaysbeekay/Hearth/releases/latest).

## Mobile app: standalone unlock

Standalone mode in the iOS/Android shell is a one-time purchase handled by
RevenueCat; connected mode is free. Store products, the RevenueCat project,
where the public SDK keys go, sandbox testing and key rotation are covered in
[`docs/mobile/revenuecat.md`](mobile/revenuecat.md).

Standalone data is stored only on the phone. Nothing is sent to Hearth or any
cloud. On Android, Auto Backup is turned off. On iOS, the database and the
document folders are marked to be left out of iCloud and computer backups
(`BackupExclusionPlugin.swift`); small settings kept in iOS preferences, such
as which modules are shown, can still be in a device backup. Backups are
encrypted files the user exports and keeps (Settings → Back up this phone),
protected by a password that can't be reset.

To set up a new phone in standalone mode:

1. On the old phone, open Settings → Back up this phone and export a backup.
   Save its password in a password manager.
2. Save the `.hearthbackup` file somewhere the new phone can reach: Files,
   iCloud Drive, Google Drive, or send it to yourself.
3. Install Hearth on the new phone and choose **Use on this device**.
4. Buy the standalone unlock, or tap **Restore purchases** if you bought it
   before on the same kind of phone with the same Apple or Google account.
   Moving between iPhone and Android means buying the unlock again.
5. Choose a currency when asked, then choose **Restore from a backup**, pick
   the file and enter its password. The currency in the backup replaces the
   one you chose. The offer shows only while the phone has no records;
   after that, use Settings → Restore from a file.

The backup file restores on either iPhone or Android. Store-listing copy is drafted in
[`docs/mobile/store-listing.md`](mobile/store-listing.md).

## Mobile app: rules shared with the server

Standalone mode works out dates and writes amounts with the server's own code.
The Due policy, Cost review, which Contract Covers a date, why a record is in
Needs attention, the Reminder plan, Snooze, Terms and renewal dates, warranty
lengths, Spending, Missing key details, how a Warranty and its Inventory items
become one Item, reading details from a scanned document, the list of
currencies and how amounts are rounded and written are kept once, in
`src/lib`, and bundled into
`ios-shell/www/rules.js`, which the app loads before `app.js`
([ADR 0010](adr/0010-phone-app-rules-are-generated.md)).

After changing one of those rules, or the reminder scheduler (below):

```bash
npm run build:shell-rules   # write rules.js and reminders.js in ios-shell/www again
npm run check:shell-rules   # what CI runs: fails if either file is out of date
```

Commit `rules.js` and `reminders.js` with the change. Never edit them by hand.

To share another rule:

1. Export it in `ios-shell/rules.ts` and run `npm run build:shell-rules`. It
   fails if the rule, or anything it imports, is outside `src/lib` or uses the
   database, files, network, environment or page. Move the rule into a module
   of its own first if so.
2. Use it in `ios-shell/www/app.js` from `HearthRules`, and delete the copy
   there. Pass it camelCase records, "today" and the default Reminder
   thresholds (`dueContext()`).
3. Check its case file in `tests/fixtures/` still runs against the app
   (`npm run test:standalone`).

The reminder scheduler, `src/lib/phoneReminders.ts`, is shared too. The same
commands bundle it into `ios-shell/www/reminders.js`, listed in
`ios-shell/reminders.ts`. It is a script of its own because it uses a timer,
which a rule can't.

The scripts are written for Android WebView 93 and iOS 17 (`TARGET` in
`scripts/build-shell-rules.mjs`). Only syntax is converted, so a shared rule
can't use a built-in method newer than those.

## Mobile app: app lock

Standalone mode has an optional app lock (Settings → App lock, off by
default). Hearth then asks for Face ID, a fingerprint or the phone's passcode
when it opens and after a minute in the background, and the app switcher shows
a plain cover. On Android 12 and older this also blocks screenshots of Hearth.

- It hides the screens. It doesn't add encryption: records are encrypted on
  the phone with or without it.
- Reminder notifications still name the record; how much of them shows on the
  phone's lock screen is set in the phone's own settings.
- "What's due in Hearth" only says that Hearth is locked, even just after you
  unlocked it (see [Siri and Shortcuts](#mobile-app-siri-and-shortcuts-ios)).
- If the phone's passcode is removed, Hearth opens without asking and says so,
  and locks again once a passcode is set.
- Connected mode isn't covered.

The code is in `ios/App/App/AppLockPlugin.swift`, `AppLockPlugin.java` and
`ios-shell/www/app.js`.

## Mobile app: send a file to Hearth

Hearth is offered when another app shares a file, such as
an attachment opened from an email. Choosing it adds the file to Documents →
Inbox, ready to file.

- **Android**: Hearth is in the share sheet for PDFs, photos and Word
  documents, and under "Open with" for PDFs and Word documents.
- **iPhone**: Hearth is listed for the same file types when a file is shared
  or opened from apps that hand over files, such as Mail and Files. It isn't
  in the Photos app's share sheet, which needs a share extension.
- One file at a time. The file goes through the same checks as one picked
  inside Hearth (15MB, and its contents must be a supported type); a file that
  is refused isn't kept. One that couldn't be saved is kept, and Hearth tries
  again when it next opens.
- With app lock on, the file is added after Hearth is unlocked.
- Before a mode is chosen, or on the purchase screen, the file waits, and a
  newer file replaces it.
- In connected mode the file is uploaded to your server's Documents → Inbox,
  by the member signed in on the phone, once they are signed in. The Inbox
  then opens, or is offered on a page with a form or fields, so that nothing typed is
  lost. A file that member already has waiting in the Inbox isn't added a
  second time. The server
  runs the same checks, and a member with read-only access is told the file
  wasn't added. If the upload doesn't get through, the phone keeps the file
  and tries again when Hearth next opens or comes back into view; the message
  has a Discard button for a file that will never get through (a reverse
  proxy's upload limit below 15MB, for example). Only pages on the saved
  server's own address (scheme, host and port) are given the file; on any
  other page, and on an Android WebView too old to say which page is asking,
  the file is dropped (Android says so). Switching the app to another server
  drops a waiting file. The server has to
  be on a version with this feature; an older one leaves the file waiting on
  the phone, without a message.

The code is in `ios/App/App/HearthSharePlugin.swift`,
`ShareReceiverActivity.java`, `SharedInbox.java`, `ios-shell/www/app.js`
(standalone) and `src/lib/nativeShare.ts` (connected).

## Mobile app: Siri and Shortcuts (iOS)

The iOS app (iOS 16 or later) offers four App Shortcuts. They show up in the
Shortcuts app and work from Siri as soon as the app is installed:

| Say | Connected mode opens | Standalone mode opens |
|---|---|---|
| "Add a contract in Hearth" | `/contracts/new` | the add-contract form |
| "Add a product in Hearth" | `/products/new` | the add-warranty form |
| "Show what's due in Hearth" | `/dashboard` | the dashboard |

**"What's due in Hearth"** answers without opening the app, in standalone
mode: what's overdue, then what's due in the next 30 days, up to five by name.
The phone has to be unlocked. In connected mode it says to ask for "Show
what's due in Hearth" instead. While app lock is on it only says "Hearth is
locked. Open Hearth to see what's due.", and the file below isn't kept.

The answer comes from a small file the app writes whenever it opens or a
record changes, with one answer per day for the next month. A day or more
after that, the answer says when it was last updated; after a month it asks
you to open Hearth. The file holds record titles and dates outside the
encrypted database, so iOS keeps it encrypted while the phone is locked, it is
left out of iPhone backups, and it is deleted when you leave standalone mode,
restore a backup or turn on app lock. It stays in the app's own storage: no App Group is needed.

English only. The other shortcuts only open a screen: they never read, say or
save household data. If the app isn't ready for it (still on the mode picker,
standalone not purchased, the server can't be reached, or a form with unsaved
input is open), it just opens the app. They need no SiriKit entitlement, so
they also work in builds signed with a free Apple Personal Team. The code is
in `ios/App/App/HearthIntents.swift`, `IntentsPlugin.swift` and
`DueSummary.swift`.
