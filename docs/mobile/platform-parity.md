# Keeping the iPhone and Android apps in step

Both apps run the same pages: `ios-shell/www` in standalone mode, and your
server's pages in connected mode. They drift apart in three places: the native
code in `ios/` and `android/`, each platform's settings, and what each web view
does by itself (opening files, downloads, Back). Browser tests see none of the
three.

## The rule

1. **Say what happens on both.** A pull request that touches `ios/`,
   `android/`, `ios-shell/`, `capacitor.config.ts` or code that asks which
   platform it is on states in its description what it does on iPhone and on
   Android: "same on both", or what differs and why.
2. **One of Hearth's own native plugins, or a new method on one, ships on both.** If one platform
   has to wait or doesn't need it, link the issue for the missing side, or give
   the reason, and list it in `ONE_PLATFORM` in
   `tests/unit/native-plugin-registration.test.ts`. That test fails when the
   two platforms' plugins or methods differ.
3. **A bug found on one phone is checked on the other.** Its issue says what
   the other one does, or "not checked".
4. **Each release is run on both phones** with the
   [device checklist](release-device-checklist.md).

Shared rules such as due dates have their own check: the case files in
`tests/fixtures/`, described in `CLAUDE.md`.

## Differences by design

These are expected. Check anything else that differs, then list it here or log
an issue.

| Area | iPhone | Android |
| --- | --- | --- |
| Oldest version | iOS 16 | Android 8 |
| Siri and Shortcuts | Yes, `IntentsPlugin.swift` | No equivalent |
| Keeping data out of device backups | `BackupExclusionPlugin.swift` marks the document folders, and the SQLite plugin's own setting in `capacitor.config.ts` excludes the database | Turned off for the whole app (`allowBackup="false"` and `data_extraction_rules.xml`, which also covers moving to a new phone) |
| Reminders queued at once, standalone mode | 60, because iOS keeps only the next 64 | 400, because Android allows 500 |
| Going back | The on-screen Back control | The on-screen control, and the system Back button or gesture |
| Look of the tab bar and Back, standalone mode | iPhone style, set in `style.css` | Material style, with larger touch targets |
| Confirming a delete, standalone mode | Action sheet | Dialog |
| Connected mode's text size | `PhoneTextSize.tsx` follows the phone's setting | The web view does it by itself |
| Screenshots while app lock is on | Allowed | Blocked on Android 12 and older |
| Document scanner | Built in; keeps the first 10 pages and says so | Needs Google Play services; stops at 10 pages |
| Receiving a file from another app | Apps that hand over files, such as Mail and Files, but not Photos | The share sheet, and "Open with" for PDFs and Word documents |
| Shared backup file | The app's copy is deleted straight after sharing | Kept in the app's cache for at least an hour, because the chosen app may read it later |
| Standalone unlock | Bought from Apple | Bought from Google, separately (not released yet, see [`mobile-app.md`](../mobile-app.md)) |
