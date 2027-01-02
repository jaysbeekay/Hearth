# Release device checklist

Run this on one real iPhone and one real Android phone before a final release.
It covers what the automated tests can't see. #843 is the longer, one-time pass
before the first store release.

Use phones, or installs of the app, that hold no real records. Some rows delete
the app or restore over its records, and records kept only on the phone go with
it: they aren't in the phone's own backups.

1. Cut a test release, `x.y.z-rc.N` (see "Releasing" in
   [`docs/development.md`](../development.md)). Install it from TestFlight on
   the iPhone, and from Google Play's internal testing track on the Android
   phone. Until that track is set up, use the APK on the GitHub release. Update
   the same way the previous version was installed: a Play install and the APK
   may be signed differently, and then can't replace each other.
   Connected mode shows the server's own pages, so also run the same test
   release (`jaysbeekay/hearth:vx.y.z-rc.N`) on a test server, never on your
   household's.
2. Copy the tables into a comment on the release pull request and fill in each
   box with "pass" or an issue number. A row that fails because of a bug already
   logged is still a fail: write that bug's number.
3. A new failure gets an issue that says what the other phone did. The
   maintainer decides whether it holds the release.

If nothing under `ios/`, `android/`, `ios-shell/` or `capacitor.config.ts`, and
no Capacitor or RevenueCat package, changed since the last release, the
connected mode table is enough. A table that can't be run, such as Android's
standalone one while the unlock can't be bought there
([`revenuecat.md`](revenuecat.md)), is recorded as "not run", not as a pass.

| | iPhone | Android |
| --- | --- | --- |
| Model and OS version | | |
| Hearth app version and build | | |
| Server version | | |

## Connected mode

| Check | iPhone | Android |
| --- | --- | --- |
| Update over the previous version: still connected and signed in | | |
| Fresh install: connect to an `https://` server and sign in | | |
| Preview a PDF and a photo, then return to the record | | |
| Export a CSV and download a document: each can be saved or sent on | | |
| Take a photo on a record: the camera opens and the photo is attached | | |
| Share a PDF to Hearth from another app: it lands in Documents → Inbox | | |
| Going back closes an open sheet first, then returns one page; Android's Back leaves the app from the dashboard | | |
| Turn on "Notify this phone": a reminder arrives with the app closed (leave it overnight) and a tap opens the record | | |
| Airplane mode: a page seen before opens, and a new one explains why it can't | | |
| Turn the phone sideways with a form and the keyboard open: fields stay reachable | | |

## Standalone mode

| Check | iPhone | Android |
| --- | --- | --- |
| Update over the previous version: records and documents are still there | | |
| Buy the unlock with a test account, reinstall, then Restore purchases | | |
| Attach a PDF and a photo to a contract, open each, and return to the record | | |
| Scan a paper document: the pages are saved and fields are suggested | | |
| Share a PDF to Hearth from another app: it lands in Documents → Inbox | | |
| Restart the phone: a reminder still arrives (leave it overnight) and a tap opens the record | | |
| App lock on: asks when opened and after a minute away, and the app switcher shows no records straight after leaving | | |
| Back up, then restore that file on the other platform's phone | | |
| Largest text size: tabs, forms and buttons can still be read and used | | |

## One platform only

| Check | Result |
| --- | --- |
| iPhone: ask Siri "What's due in Hearth" in standalone mode | |
| Android: a reminder shows Hearth's own icon, in both modes | |
