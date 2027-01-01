# Publishing Hearth to the App Store

Every step from the repository as it stands to a live App Store listing, in the
order to do them. It covers the first release in full, then what changes for
later updates.

This guide is for Apple's App Store only. Google Play has its own forms and
is not covered here. Section 25 lists which parts of the store checklist in
#842 this guide answers and which are left.

Three other documents hold the detail for their own part. This guide says when
to use each, and doesn't repeat their commands:

- [`ios-testflight.md`](./ios-testflight.md): the build workflow, its signing
  secrets and the proof run.
- [`../mobile/revenuecat.md`](../mobile/revenuecat.md): the purchase setup and
  its device test matrix.
- [`demo.md`](./demo.md): the public demo server that App Review signs in to.

Apple's rules and screens change. Everything about Apple here was checked
against Apple's own pages on 27 December 2026, and each section links its
source. If a screen doesn't match, trust the linked page.

## Contents

1. [Where things stand](#1-where-things-stand)
2. [Decisions to make first](#2-decisions-to-make-first)
3. [Join the Apple Developer Program](#3-join-the-apple-developer-program)
4. [Agreements, tax, banking and compliance](#4-agreements-tax-banking-and-compliance)
5. [Register the App ID](#5-register-the-app-id)
6. [Create the app record](#6-create-the-app-record)
7. [Set up the purchase](#7-set-up-the-purchase)
8. [Changes to the repository](#8-changes-to-the-repository)
9. [Signing and the GitHub secrets](#9-signing-and-the-github-secrets)
10. [First build to TestFlight](#10-first-build-to-testflight)
11. [Test on real devices](#11-test-on-real-devices)
12. [Get the demo server ready for App Review](#12-get-the-demo-server-ready-for-app-review)
13. [Fill in the listing](#13-fill-in-the-listing)
14. [App privacy answers](#14-app-privacy-answers)
15. [Age rating](#15-age-rating)
16. [Price and availability](#16-price-and-availability)
17. [App Review information](#17-app-review-information)
18. [Cut the release build](#18-cut-the-release-build)
19. [Submit for review](#19-submit-for-review)
20. [During and after review](#20-during-and-after-review)
21. [Release](#21-release)
22. [Later updates](#22-later-updates)
23. [Yearly upkeep](#23-yearly-upkeep)
24. [Final checklist](#24-final-checklist)
25. [How this maps to issue 842](#25-how-this-maps-to-issue-842)

## 1. Where things stand

As of 29 December 2026, on `main`:

| Item | State |
| --- | --- |
| Bundle ID | `com.cjak.hearth` (`capacitor.config.ts`, Xcode project) |
| App name on the home screen | Hearth (`CFBundleDisplayName`) |
| Devices | iPhone and iPad (`TARGETED_DEVICE_FAMILY = "1,2"`), iOS 16.0 or later |
| Team ID in the project and workflow | `NANJZZ9DQR`, now a paid membership that can upload to App Store Connect |
| Build workflow | `.github/workflows/ios-testflight.yml` is merged and its secrets are set. Its first build reached TestFlight on 29 December 2026 (version 0.23.0, build 20261229.81444), and it is part of `release.yml`'s `artifacts` job |
| App icon | One 1024×1024 PNG with no transparency, as Apple requires. Still the old violet (#629) |
| Privacy manifest | `ios/App/App/PrivacyInfo.xcprivacy` exists: no tracking, no collected data, two required-reason APIs declared |
| Permission texts | Camera, Face ID and photo library are in `Info.plist`. Local network has none (#843) |
| Export compliance key | `ITSAppUsesNonExemptEncryption` is not in `Info.plist` |
| Entitlements file | None. The app needs no extra capabilities today |
| RevenueCat keys | The iOS key is in `ios-shell/www/app.js` (#399), in builds made after 29 December 2026. Build 0.23.0 (20261229.81444) predates it and can't sell the unlock. The Android key is there too, in builds made after 1 January 2027 |
| Privacy policy | `PRIVACY.md`, linked from the app at `https://github.com/jaysbeekay/Hearth/blob/main/PRIVACY.md` |
| Demo server | Described in `demo.md`. Confirm it is running before submission |
| Store checklist issues | #842 (submission), #843 (real devices), #399 (purchase), #629 (icon) |

The order below matters. Enrolment and the agreements can take days and block
everything after them, so start them first and do the repository work while
you wait.

## 2. Decisions to make first

Each of these changes what you type into Apple's forms, and some are hard to
change later.

1. **Individual or organisation.** This sets the seller name shown on the App
   Store: your legal name for an individual, the organisation's legal name for
   an organisation. `PRIVACY.md` names the developer as CJAK Consulting, and
   #834 asks that the policy and the listing name the same developer. So
   either enrol the organisation, or enrol as an individual and change the
   policy to match. See section 3 for what each needs.
2. **The App Store name.** App names must be unique across the store, and
   "Hearth" on its own may already be taken. You find out when you create the
   app record (section 6). Have a fallback ready, 30 characters or fewer, such
   as "Hearth: Household Records". The name under the home screen icon stays
   "Hearth" either way.
3. **The price of the standalone unlock.** One price tier in your base
   currency. Apple converts it for other countries.
4. **Which countries to sell in.** All of them is the default. France has an
   extra encryption form for apps like Hearth (section 8.2), so decide whether
   to file it or leave France out at launch.
5. **Whether you are a "trader" under the EU Digital Services Act.** If you
   are, Apple shows an address, phone number and email on the listing in the
   EU. Apple can't decide this for you (section 4).
6. **The icon** (#629): keep the violet icon or switch to the blue used in the
   app. Changing the icon after launch is possible but needs a new build.
7. **Category.** Productivity as primary fits best. Finance or Lifestyle are
   reasonable secondary choices. A Finance category can draw closer review of
   the Wealth module, so choose it only if you want that audience.
8. **Support contact.** A support web page and an email address that you will
   actually read. Both are shown publicly.

## 3. Join the Apple Developer Program

Source: [Apple Developer Program enrolment](https://developer.apple.com/programs/enroll/).

The fee is US$99 per membership year, shown in local currency when you pay.

**Before you start**

1. Sign in at [account.apple.com](https://account.apple.com) and check that
   two-factor authentication is on for the Apple Account you will use.
2. Check that the account's first and last name are your real legal name.
   Apple says an alias, nickname or company name there delays approval.

**As an individual** (also sole traders)

1. Go to [developer.apple.com/programs/enroll](https://developer.apple.com/programs/enroll/)
   and choose **Start your enrollment**, or enrol in the Apple Developer app
   on an iPhone or Mac.
2. Choose **Individual / Sole Proprietor**.
3. Enter your legal name, phone number and street address. Apple doesn't
   accept a P.O. box. You may be asked to photograph a government ID.
4. Accept the Apple Developer Program License Agreement and pay.

**As an organisation**

You also need all of these before starting:

- The organisation is a legal entity. Trading names and branches aren't
  accepted.
- A D-U-N-S Number for it. Look it up or request one, free, through Apple's
  [D-U-N-S lookup](https://developer.apple.com/enroll/duns-lookup/). A new
  number can take days to reach Apple.
- An email address at the organisation's own domain, and a working public
  website on that domain.
- You have the legal authority to sign agreements for it. Apple may phone to
  confirm.

Then enrol as above, choosing **Company / Organization**.

**After enrolment is approved**

1. Go to [developer.apple.com/account](https://developer.apple.com/account) →
   **Membership details** and note the **Team ID**.
2. If it is still `NANJZZ9DQR`, nothing changes in the repository.
3. If it is different (likely if you enrolled an organisation), the Team ID
   must be changed in a PR before any build:
   - `DEVELOPMENT_TEAM` in `ios/App/App.xcodeproj/project.pbxproj` (four
     places);
   - `TEAM_ID` in `.github/workflows/ios-testflight.yml`;
   - the team mentioned in `ios-testflight.md`.
4. In Xcode → Settings → Accounts, sign in with the enrolled Apple Account so
   the paid team appears.

## 4. Agreements, tax, banking and compliance

Do this in [App Store Connect](https://appstoreconnect.apple.com) as the
Account Holder. The standalone unlock is a paid purchase, and purchases don't
load, even in the sandbox, until the Paid Apps agreement is active.

1. **Business → Agreements.** Accept the **Free Apps** agreement if it isn't
   already active, then request and accept the **Paid Apps** agreement.
2. **Banking.** Add the bank account that Apple pays into. Apple also asks for
   the account holder's address.
3. **Tax forms.** Complete every form App Store Connect lists. There is
   always a U.S. form (for a developer outside the U.S. this is normally a
   W-8BEN for an individual or a W-8BEN-E for a company), and there may be
   forms for your own country. Ask your accountant if unsure.
4. Wait for the Paid Apps agreement to show **Active**. Bank and tax checks
   can take a few days.
5. **Digital Services Act.** Business → Agreements → scroll to **Compliance**
   → **Complete Compliance Requirements**. Every developer must declare a
   trader status, even if not selling in the EU.
   - Not a trader: choose "This is not a trader account". Nothing is shown.
   - Trader: an organisation's D-U-N-S address is shown automatically, and you
     add a phone number and email. An individual adds an address or P.O. box,
     a phone number and an email. These are shown on the EU listing.

   Source: [Manage DSA trader requirements](https://developer.apple.com/help/app-store-connect/manage-compliance-information/manage-european-union-digital-services-act-trader-requirements).
6. **Small Business Program** (optional). It lowers Apple's commission for
   developers under its earnings limit. Apply at
   [developer.apple.com/app-store/small-business-program](https://developer.apple.com/app-store/small-business-program/)
   after enrolling. The reduced rate isn't backdated, so apply before launch.

## 5. Register the App ID

1. [developer.apple.com/account](https://developer.apple.com/account) →
   **Certificates, Identifiers & Profiles** → **Identifiers** → **+**.
2. Choose **App IDs** → **Continue** → type **App** → **Continue**.
3. Description: `Hearth`. Bundle ID: **Explicit**, `com.cjak.hearth`.
4. Capabilities: leave the defaults. In-App Purchase is on for every App ID
   and can't be turned off. Hearth has no entitlements file, so it needs
   nothing else. Face ID, the camera, local notifications and Shortcuts need
   no capability.
5. **Continue** → **Register**.

If Apple says the bundle ID isn't available, another team has registered it.
Stop and raise it: the ID would then have to change in `capacitor.config.ts`,
both native projects, the workflow, the RevenueCat doc and the Play Store
listing, and that is a PR of its own.

If a later change adds an entitlements file (for example iCloud), enable that
capability here first, then regenerate the provisioning profile (section 9).

## 6. Create the app record

Source: [Add a new app](https://developer.apple.com/help/app-store-connect/create-an-app-record/add-a-new-app).

1. App Store Connect → **Apps** → **+** → **New App**.
2. Fill in:

   | Field | Value |
   | --- | --- |
   | Platforms | iOS |
   | Name | Hearth, or your fallback (30 characters at most) |
   | Primary Language | English (U.K.), English (Australia) or English (U.S.), whichever matches the spelling in your listing text |
   | Bundle ID | `com.cjak.hearth` (appears in the list once section 5 is done) |
   | SKU | Any private reference, e.g. `hearth-ios`. Never shown, can't be changed |
   | User Access | Full Access |

3. **Create**.
4. Open the app → **General → App Information** and copy the numeric
   **Apple ID** (for example `1234567890`). This is the `ASC_APP_APPLE_ID`
   repository variable in section 9.

The bundle ID and SKU are permanent. The name can be changed with a later
version.

## 7. Set up the purchase

Follow [`../mobile/revenuecat.md`](../mobile/revenuecat.md) sections 1 and 2.
In short, for the App Store side:

1. App Store Connect → the app → **Monetization → In-App Purchases** → **+**.
2. Type **Non-Consumable**. Reference name: `Standalone unlock`. Product ID:
   `standalone_unlock`, exactly. A product ID can never be reused once
   created, even after deletion.
3. On the purchase's page:
   - **Availability**: all countries you sell the app in.
   - **Price Schedule**: your price from section 2.
   - **App Store Localization**: a display name and a short description in the
     primary language. This is the text on Apple's purchase sheet.
   - **Review Information → Screenshot**: a screenshot of the purchase screen
     in the app. It is for the reviewer only. Any simulator screenshot of the
     paywall will do.
   - **Review Notes**: one line, such as "Unlocks standalone mode, which keeps
     records on the device with no server. Reached from the first screen:
     Use on this device."
   - **Tax Category**: leave the default unless your tax adviser says
     otherwise.
4. The status should move from **Missing Metadata** to **Ready to Submit**.
5. **Users and Access → Integrations → In-App Purchase** → generate an
   **In-App Purchase Key**. Download the `.p8` (once only) and note the Key ID
   and Issuer ID. These go into the RevenueCat dashboard and nowhere else.
6. In RevenueCat: create the project, the App Store app, the
   `standalone_mode` entitlement, attach `standalone_unlock`, put it in the
   current offering, and copy the public `appl_…` SDK key.
7. **Users and Access → Sandbox** → **Test Accounts** → **+**. Create a
   sandbox Apple Account with an email address that isn't already an Apple
   Account. You use it to test buying without being charged.

Your first in-app purchase must be submitted together with an app version
(section 19). It can't be reviewed on its own.
Source: [Submit an In-App Purchase](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/submit-an-in-app-purchase).

## 8. Changes to the repository

Each of these is a normal PR. None is done by this guide.

### 8.1 RevenueCat key (#399), required

Done for iOS on 29 December 2026: `REVENUECAT_API_KEY_IOS` in
`ios-shell/www/app.js` holds the `appl_…` key. Submit a build made after that
change, because an earlier build can't load the price. The steps and the leak
check are in `revenuecat.md` section 3. The Android key was added on
1 January 2027 for the Play release and doesn't affect the iPhone app.

### 8.2 Export compliance, required decision

Standalone mode encrypts its database with SQLCipher (`iosIsEncryption: true`
in `capacitor.config.ts`). That is a standard encryption algorithm that
doesn't come from Apple's operating system. Backups are encrypted with Web
Crypto, and connections use the system's HTTPS, both of which are Apple's own.

What Apple's pages say about this case:

- Encryption limited to what is inside Apple's operating system needs no
  documents.
- A standard algorithm not provided by Apple's operating system needs a
  **French encryption declaration**, and only if the app is distributed in
  France.
- Proprietary algorithms need a U.S. classification (CCATS). Hearth has none.
- You are responsible for reading the U.S. export rules and deciding whether
  your app needs anything further. Apple doesn't decide it for you.

Sources: [Overview of export compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance),
[Export compliance documentation for encryption](https://developer.apple.com/help/app-store-connect/reference/app-information/export-compliance-documentation-for-encryption/),
[Complying with encryption export regulations](https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations).

This is a legal declaration made in your name, so it is your call. The two
practical routes:

- **Launch without France.** Untick France in section 16. When App Store
  Connect asks the encryption questions for a build, answer that the app uses
  a standard algorithm outside Apple's operating system and that it isn't
  available in France. No document is asked for.
- **Launch with France.** File the declaration with ANSSI, the French
  authority, then upload the approved form under the app → **General → App
  Information → App Encryption Documentation**. Apple reviews it and gives you
  a code. Allow weeks.

Until `Info.plist` says otherwise, App Store Connect asks these questions for
every uploaded build, and each build sits in TestFlight as **Missing
Compliance** until you answer. To stop the questions once you have decided:

- If your answer needs no documents, a PR adds `ITSAppUsesNonExemptEncryption`
  to `ios/App/App/Info.plist`. Apple says to set it to `NO` only if the app
  uses no encryption or only exempt forms, so with SQLCipher in the app, check
  the wording of Apple's page against your answer before choosing `NO`.
- If Apple gave you a code, the PR sets the key to `YES` and adds
  `ITSEncryptionExportComplianceCode` with that code.

### 8.3 Local network permission text (#843), recommended

Connected mode can reach a server on the home network by a `.local` or
`.home.arpa` name. iOS then shows its local network prompt, and `Info.plist`
has no `NSLocalNetworkUsageDescription`, so the prompt has no explanation from
Hearth. Reviewers see this prompt. A one-line PR adds the text, for example
"Hearth connects to your own Hearth server on your home network."

Whether plain `http://` to those names loads at all in a release build is one
of the device checks in #843. Run that check before submitting. If it fails,
it needs a fix, or the connect screen must stop offering `http://`.

### 8.4 Icon (#629), optional

If you chose a new icon, replace
`ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png` with a
1024×1024 PNG with no transparency and no rounded corners (iOS rounds them).
App Store Connect takes the store icon from the build, so there is no separate
upload.

### 8.5 Privacy policy address, check

Apple needs a public web address for the policy, and the app must link to it
(guideline 5.1.1). The app already links to the GitHub address in section 1,
and that address works in the listing too. If you would rather use your own
domain, publish the policy there and change the link in `ios-shell/www/app.js`
in the same PR.

Before submitting, read `PRIVACY.md` once more against sections 14 and 2.1 of
this guide: the developer name and contact must match the listing, and what it
says about purchases must match the privacy answers.

### 8.6 Already in place, no change needed

- The privacy manifest. Capacitor and RevenueCat ship their own manifests for
  their code.
- Camera, Face ID and photo library permission texts.
- Restore purchases on the purchase screen (guideline 3.1.1 requires it).
- The workflow builds on GitHub's `xcode-27` image with Xcode 27 and the
  iOS 27 SDK. Since 28 April 2026 Apple only accepts uploads built with
  Xcode 26 or later
  ([upcoming requirements](https://developer.apple.com/news/upcoming-requirements/)),
  and its upload warning ITMS-90725 says the iOS 27 SDK is required from
  April 2027.
- Hearth has no in-app account creation, so the in-app account deletion rule
  doesn't apply. Say so in the review notes (section 17).

## 9. Signing and the GitHub secrets

Follow [`ios-testflight.md`](./ios-testflight.md), "Secrets to add", steps 1
to 4. You need the paid membership (section 3), the App ID (section 5) and the
app record (section 6) first. The result is six repository secrets and one
repository variable in `jaysbeekay/Hearth`:

| Name | Kind | From |
| --- | --- | --- |
| `IOS_DIST_CERT_P12_BASE64` | secret | Apple Distribution certificate exported from Keychain Access |
| `IOS_DIST_CERT_PASSWORD` | secret | The password you set on that export |
| `IOS_PROVISIONING_PROFILE_BASE64` | secret | An **App Store Connect** distribution profile for `com.cjak.hearth` |
| `ASC_API_KEY_ID` | secret | App Store Connect API team key, role App Manager |
| `ASC_API_ISSUER_ID` | secret | Shown above the API keys list |
| `ASC_API_KEY_P8_BASE64` | secret | The key's `.p8` file, downloadable once |
| `ASC_APP_APPLE_ID` | variable | The numeric Apple ID from section 6 |

Notes that are easy to miss:

- The App Store Connect API key here and the In-App Purchase key in section 7
  are two different keys on two different tabs.
- Keep the `.p12`, both `.p8` files and their passwords in a password manager.
  Apple won't let you download a `.p8` twice.
- Never paste any of these values into an issue, a PR or chat.
- Add them at repository level for now. They move to the `release`
  environment only after the proof run passes.

## 10. First build to TestFlight

1. Merge the PRs from section 8 that you chose to do.
2. GitHub → **Actions** → **Build iOS and upload to TestFlight** → **Run
   workflow**. Branch `main`, tick **Upload to TestFlight**.
3. Wait for a green run, then work through the proof run checks in
   `ios-testflight.md`, "Before the first upload".
4. App Store Connect → the app → **TestFlight**. The build appears after
   processing, usually within half an hour. Apple emails you if processing
   finds a problem, such as a missing permission text.
5. If the build shows **Missing Compliance**, click **Manage** and answer the
   encryption questions as decided in section 8.2.
6. **TestFlight → Test Information**: fill in the beta app description,
   feedback email and privacy policy address. Internal testing works without
   these, external testing doesn't.
7. **TestFlight → Internal Testing → +** : create a group, add yourself (any
   App Store Connect user, up to 100), and add the build.
8. On your iPhone, install the **TestFlight** app, accept the email invite and
   install Hearth.

Internal testers get builds straight away with no review. External testers
(up to 10,000, by email or public link) need the first build of each version
to pass a short beta review. External testing is optional for a first
release.

`ios-testflight.yml` is part of `release.yml`'s `artifacts` job, so a release
starts the iOS build and fails if that build fails (`ios-testflight.md`, "Part of the
release").

## 11. Test on real devices

A TestFlight build is the same binary that App Review gets, so this is where
to find what a reviewer would find.

1. **Purchase**: run the release checklist table in `revenuecat.md` and record
   the results on #399. For sandbox purchases, turn on Developer Mode on the
   iPhone (Settings → Privacy & Security → Developer Mode), then sign in with
   the sandbox account from section 7 under Settings → Developer → Sandbox
   Apple Account. On older iOS versions it is under Settings → App Store.
   Purchases in a TestFlight build aren't charged either.
2. **Everything else**: run the list in #843 on one iPhone, and on an iPad if
   you can, since the app is offered for iPad and reviewers often test there.
   Record the device, iOS version and build number on #843.
3. Check both orientations on iPad and that nothing is cut off. Hearth
   declares all iPad orientations, which also means it must work in iPad
   multitasking sizes.
4. Fix what fails, cut a new build, and repeat the parts that failed.

Don't submit until a fresh install can: connect to the demo server and sign
in, buy the unlock in the sandbox, restore it after a reinstall, add a record
in standalone mode, scan a document, and get a reminder.

## 12. Get the demo server ready for App Review

Connected mode needs a server, and a reviewer doesn't have one. Guideline 2.1
requires a working demo account for anything behind a sign-in, and an app the
reviewer can't get into is rejected.

1. Check the demo from `demo.md` is deployed and reachable from outside your
   network over `https://`, on a phone on mobile data.
2. Sign in with the visitor login from `demo.md` and check the seeded records
   and documents are there.
3. The Render copy takes about a minute to wake from idle, and a reviewer may
   give up before then. Give the reviewer the Fly.io address, and say in the
   notes that the first load can take a few seconds.
4. Keep it running from submission until the app is approved, and afterwards:
   every update is reviewed again against the same notes.
5. The demo resets when it restarts, which suits review. Say so in the notes
   so a reviewer isn't surprised when their test record disappears.

## 13. Fill in the listing

App Store Connect → the app → **Distribution**. The version page on the left
is **1.0 Prepare for Submission**. Change the version number there to match
the release you will tag, for example `0.24.0`. It must equal the version in
the build, which the workflow takes from the tag.

Source for the fields: [App information](https://developer.apple.com/help/app-store-connect/reference/app-information/app-information)
and [Platform version information](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information).

### 13.1 Version page

| Field | Limit | Notes for Hearth |
| --- | --- | --- |
| Screenshots | See 13.3 | iPhone and iPad sets are both required |
| Promotional Text | 170 characters | Optional. Can be changed at any time without a new version |
| Description | 4,000 characters | Plain text, no formatting. Say early that connected mode needs your own Hearth server and that standalone mode is a one-time paid unlock (#842) |
| Keywords | 100 bytes | Comma-separated, no spaces after commas. Don't repeat the app name or use other apps' names |
| Support URL | Required | A page with a way to contact you. The repository's Issues page works, a page of your own with an email address is better |
| Marketing URL | Optional | The repository or a project site |
| Version | | Must match the build |
| Copyright | | e.g. `2026 CJAK Consulting`. Apple adds the © |
| Routing App Coverage File | | Leave empty |
| App Clip, iMessage, Apple Watch | | Leave empty |
| Build | | Chosen in section 19 |
| Game Center | | Off |
| App Review Information | | Section 17 |
| Version Release | | Section 21 |

There is no "What's New" text on a first version. From the second version on
it is required.

### 13.2 App Information page (General → App Information)

| Field | Limit | Notes |
| --- | --- | --- |
| Name | 30 characters | From section 6 |
| Subtitle | 30 characters | Shown under the name, e.g. "Contracts, warranties, renewals" |
| Primary and secondary category | | From section 2 |
| Content Rights | | "Does your app contain, show, or access third-party content?" No. Hearth shows only the user's own records |
| Age Rating | | Section 15 |
| License Agreement | | Leave Apple's standard agreement unless you have your own |
| App Encryption Documentation | | Only if you took the France route in section 8.2 |

### 13.3 Screenshots

Source: [Screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications).

- PNG or JPEG, no transparency, between 1 and 10 per device size.
- **iPhone**: Apple requires at least one screenshot for "iPhone with
  Dynamic Island (medium display)": 1206×2622 portrait (or 1179×2556). The
  larger 6.9-inch size, 1320×2868, is optional (checked 29 December 2026).
- **iPad**: required because Hearth runs on iPad. Use the 13-inch size,
  2064×2752 portrait (or 2048×2732). Apple scales it down for smaller iPads.
- Landscape versions of the same sizes are accepted.

How to take them:

1. On a Mac, build and run the app from Xcode in the **iPhone 17** simulator
   (1206×2622) and the **iPad Pro 13-inch** simulator.
2. Put the app in a state worth showing. In connected mode, point it at the
   demo server. In standalone mode, add a few realistic records.
3. In the Simulator, **File → Save Screen** (⌘S) saves a screenshot at exactly
   the right pixel size.

What to show, and what not to (guideline 2.3):

- The app in use: the dashboard with due items, a contract's detail page, the
  document scan, a reminder, standalone mode. Not the connect screen or the
  sign-in screen (#842).
- Only the app's real screens. Captions and device frames around them are
  fine. Screens the app doesn't have are not.
- No personal data. Use the demo household.
- No mention of Android, Google Play, or prices. Prices differ by country.

App previews (videos) are optional. Skip them for a first release.

From April 2027 Apple also requires iPhone Duo (the folding iPhone)
screenshots for apps built with the iOS 27.1 SDK or later. The workflow now
builds with Xcode 27, whose default on GitHub's image is 27.1 or later, so
this applies to Hearth's builds from then. The sizes are 1398×2034 (outer
display) and 2007×2853 (inner display), portrait or landscape. Apple's page
doesn't say whether both displays are needed (checked 30 December 2026), so
plan for both, taken in the **iPhone Duo** simulator.

## 14. App privacy answers

App Store Connect → the app → **Trust & Safety → App Privacy**.

1. **Privacy Policy URL**: the address from section 8.5.
2. **Get Started** on the data collection questions. Apple's definition of
   "collect" is data sent off the device to you or to a third party such as an
   SDK vendor. Records in standalone mode stay on the phone. Records in
   connected mode go to the user's own server, which you don't run and can't
   read.
3. Answer **Yes, we collect data from this app**, because RevenueCat receives
   purchase data.
4. Declare, following
   [RevenueCat's App Privacy guide](https://www.revenuecat.com/docs/platform-resources/apple-platform-resources/apple-app-privacy):

   | Data type | Purposes | Linked to the user | Used for tracking |
   | --- | --- | --- | --- |
   | Purchases → Purchase History | App Functionality, Analytics | No. Hearth uses RevenueCat's anonymous IDs (`appUserID: null`) | No |

   RevenueCat's guide also says coarse location "may apply", because it
   derives a country from the IP address. Read that section of its guide and
   decide. If you declare it: Location → Coarse Location, same purposes, not
   linked, not used for tracking.
5. Everything else: not collected. Hearth has no analytics, advertising or
   crash reporting SDK. On-device document scanning uses Apple's own
   frameworks and sends nothing.
6. **Push reminders (#1082), only in a build that names a push relay.** The
   phone's push token and each encrypted reminder pass through the relay you
   run and through Apple's push service. The relay keeps neither (it holds
   send counts in memory for up to an hour), and it can't read a reminder, so
   under Apple's definition in step 2 this should not count as collected.
   Read Apple's current wording before relying on that. If you decide it is
   collected, or the relay starts keeping tokens: Identifiers → Device ID,
   App Functionality, not linked, not used for tracking. `PRIVACY.md`
   describes the relay under "Push to the phone app".
7. **Publish**.

These answers must agree with `PRIVACY.md` and with the app's privacy
manifest. If a later change adds an SDK that sends data, update all three.

## 15. Age rating

General → App Information → **Age Rating** → **Edit**. Apple moved to a new
set of ratings (4+, 9+, 13+, 16+, 18+) and questions in 2026.
Source: [Age ratings values and definitions](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions).

Answers for Hearth as it is on `main`:

| Question group | Answer | Why |
| --- | --- | --- |
| Parental Controls, Age Assurance | No | The app has neither |
| Unrestricted Web Access | No | The app opens only the user's own server and a few fixed links. Check this again if a change lets users browse arbitrary sites inside the app |
| User-Generated Content | No | Records are private to one household and aren't published to other users |
| Social Media, Messaging and Chat | No | The optional AI assistant on a server talks to an AI provider, not to other people. If the form asks about AI chat separately, answer it for the assistant |
| Shared Location | No | |
| Advertising | No | |
| Mature themes, medical, sexuality, violence, gambling, contests, loot boxes | None | |

The result should be 4+. If Apple's form has a question this table doesn't
cover, answer it truthfully for what the app does, not from this table.

## 16. Price and availability

App Store Connect → the app → **Monetization → Pricing and Availability**.

1. **Price**: Free. The unlock is the in-app purchase from section 7.
2. **Availability**: all countries and regions, minus France if you took that
   route in section 8.2. Some regions ask for extra details when selected
   (for example a business licence number for mainland China game apps, which
   doesn't apply here). Follow any prompt App Store Connect shows.
3. **Pre-order**: off.
4. **iPhone and iPad apps on Apple silicon Macs** and **Apple Vision Pro**:
   both default to available. Untick them. Hearth hasn't been tested there,
   and a reviewer may test anywhere the app is offered.
5. **Tax category**: leave the default (App Store software).

## 17. App Review information

On the version page, under **App Review Information**.

1. **Sign-in required**: ticked. User name and password: the visitor login
   from `demo.md`.
2. **Contact Information**: your name, phone number and email. Apple may call
   or write during review.
3. **Notes** (4,000 bytes). The reviewer reads this first. A draft to
   adapt, with the real demo address filled in:

   ```text
   Hearth keeps a household's records: contracts, warranties, renewal dates
   and their documents. It works in two ways, chosen on the first screen.

   1. Connect to your server (free). Hearth is self-hosted: each household
      runs its own Hearth server. There is no sign-up in the app and no
      account with us. Accounts are created by the household's administrator
      on their own server, so the app has no account creation or deletion.
      To review this mode, enter this server address on the first screen:
        https://<demo address>
      then sign in with the user name and password given above. The first
      load can take a few seconds. The demo resets itself, so records you add
      may disappear.

   2. Use on this device (one-time purchase). Standalone mode keeps
      everything on the device in an encrypted database. It is unlocked by
      the non-consumable in-app purchase "standalone_unlock", submitted with
      this version. "Restore purchases" is on the same screen.

   The app is not a website wrapper. Native features: standalone mode with an
   on-device database and no network, document scanning with on-device text
   recognition, local reminder notifications, Face ID app lock, encrypted
   backup and restore, and Siri Shortcuts ("What's due in Hearth").

   Permissions: camera and photo library to attach and scan documents, Face
   ID for the optional app lock, notifications for reminders (asked only
   when the user turns reminders on), local network when the household's
   server is on the home network.

   Privacy: we receive no user records. Purchases are handled by Apple and
   RevenueCat with an anonymous ID.
   ```

4. **Attachment**: optional. A short screen recording of the purchase and of
   connecting to the demo helps if the first review goes badly.

The guidelines most likely to come up for Hearth, and what answers them
([App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)):

| Guideline | Risk | What covers it |
| --- | --- | --- |
| 2.1 App completeness | Reviewer can't get past the connect screen, or the purchase fails | Demo server and login, the purchase in "Ready to Submit" and in the same submission |
| 2.3 Accurate metadata | Screenshots or text that don't match the app, or mention other platforms | Section 13.3 |
| 3.1.1 In-app purchase | Unlocking features any other way, or no restore | The unlock is only sold through the App Store, restore is on the purchase screen. Don't link to or mention any other way to pay |
| 4.2 Minimum functionality | "This is a website in a wrapper" | The native features listed in the notes |
| 5.1.1 Privacy | No policy link in the app, or permission prompts with no clear reason | Policy link in the app, permission texts, section 8.3 |
| 5.1.2 Data use | Privacy answers that don't match what the SDKs send | Section 14 |

## 18. Cut the release build

1. Make sure `main` has everything: the RevenueCat key, the fixes from device
   testing, and the CHANGELOG.
2. Release as usual ([Releasing](../development.md#releasing)). The tag's version must be the
   version on the App Store Connect version page (section 13).
3. The release run starts the iOS build and waits for it. If only the iOS
   build failed because GitHub had no macOS runner, start it again by hand:
   Actions → **Build iOS and upload to TestFlight** → **Run workflow** → "Use
   workflow from" set to the tag.
4. Wait for the build to finish processing in TestFlight and answer the
   compliance question if asked.
5. Install that exact build from TestFlight and run the short check at the end
   of section 11 once more.

A version number can't be reused once it has been released on the App Store.
Any number of builds of a version can be uploaded before that.

## 19. Submit for review

1. Version page → **Build** → **Add Build** → choose the build from section
   18 → **Done**.
2. Scroll to **In-App Purchases and Subscriptions** on the version page →
   **Select In-App Purchases** → tick `standalone_unlock` → **Done**. This
   section only appears while a purchase is waiting for its first review.
3. **Save**, then **Add for Review**.
4. App Store Connect lists anything missing. Fix each item and try again.
5. Answer the questions it asks at this point:
   - **Export compliance**, if the build hasn't been answered yet.
   - **Content rights**, if not set in section 13.2.
6. On the draft submission, check it holds both the app version and the
   in-app purchase, then **Submit for Review**.

## 20. During and after review

The status moves through **Waiting for Review**, **In Review**, then one of
the outcomes below. Apple emails each change. Most reviews finish within a
day or two. A first submission with a purchase can take longer.

- **Pending Developer Release**: approved, waiting for you (section 21).
- **Ready for Distribution**: approved and released.
- **Rejected** or **Metadata Rejected**: the reason and the guideline number
  are under the app → **App Review** → the submission's messages.

If it is rejected:

1. Read the whole message. It usually names a screen and includes a
   screenshot.
2. If it is a misunderstanding (for example the reviewer couldn't reach the
   demo), reply in the same thread with what to do. No new build is needed.
3. If only the listing is wrong (**Metadata Rejected**), fix the text or
   screenshots and resubmit. No new build is needed.
4. If the app must change, fix it in a PR, cut a new build (same version, the
   build number rises on its own), swap the build on the version page, and
   resubmit.
5. If you think the decision is wrong, reply first. If that fails, use
   **Submit an appeal** on the same page.

Keep the demo server up and your phone and email reachable for the whole
review. A reviewer who can't sign in rejects rather than waits.

## 21. Release

On the version page, **Version Release** decides what happens on approval:

- **Manually release this version**: recommended for the first release. On
  approval the status is Pending Developer Release, and you click **Release
  This Version** when ready.
- **Automatically release this version**: goes live on approval.
- **Automatically release, no earlier than** a date.

After release:

1. The listing can take up to a day to appear in every country's store and
   in search.
2. Install from the App Store on a device that never had a TestFlight build.
   Buy the unlock with a real Apple Account. This is the first real-money
   purchase, so check it shows in RevenueCat as a production purchase, then
   refund yourself through [reportaproblem.apple.com](https://reportaproblem.apple.com)
   if you wish.
3. Add the App Store link to the README.
4. Close #842 and #399 with the evidence.

## 22. Later updates

1. On the app's page, **+** next to iOS App → enter the new version number.
2. Fill in **What's New in This Version** (4,000 characters). The CHANGELOG
   section for the release, in plain words, works.
3. Tag the release. The workflow uploads the build.
4. Select the build, **Add for Review**, **Submit for Review**.
5. Updates offer **Phased Release for Automatic Updates**: the update reaches
   a growing share of devices over seven days, and you can pause it.
6. Change screenshots only when the screens have changed. Update the privacy
   answers and age rating when what the app does has changed.

New in-app purchases after the first can be submitted without an app version.

## 23. Yearly upkeep

| What | When | Where |
| --- | --- | --- |
| Developer Program membership | Every year. If it lapses the app leaves the store | developer.apple.com → Membership |
| Apple Distribution certificate | Expires after one year. Create a new one, regenerate the provisioning profile, update `IOS_DIST_CERT_P12_BASE64`, `IOS_DIST_CERT_PASSWORD` and `IOS_PROVISIONING_PROFILE_BASE64` | `ios-testflight.md` |
| Provisioning profile | Expires after one year, and whenever a capability is added | Same |
| Agreements | Apple updates them now and then. Uploads and purchases stop until the Account Holder accepts | App Store Connect → Business |
| Xcode and SDK minimum | Apple raises it each spring | [Upcoming requirements](https://developer.apple.com/news/upcoming-requirements/), then the `runs-on` line in both iOS workflows (`ios-testflight.yml`, `ios-check.yml`) |
| TestFlight builds | Expire 90 days after upload | Upload a new one |
| Demo server | Must work at every review | `demo.md` |

Installed copies of the app keep working when a certificate or profile
expires. Only new uploads are affected.

## 24. Final checklist

Accounts
- [ ] Individual or organisation decided, and `PRIVACY.md` names the same developer
- [ ] Apple Developer Program membership active
- [ ] Team ID checked against the project and workflow
- [ ] Paid Apps agreement active, with banking and tax complete
- [ ] DSA trader status declared

App Store Connect
- [ ] App ID `com.cjak.hearth` registered
- [ ] App record created, numeric Apple ID copied
- [ ] `standalone_unlock` created and Ready to Submit
- [ ] RevenueCat project, entitlement and offering set up
- [ ] Sandbox test account created

Repository
- [ ] RevenueCat iOS key in `app.js` (#399)
- [ ] Export compliance decided, `Info.plist` key added if applicable
- [ ] Local network permission text added (#843)
- [ ] Icon decided (#629)
- [ ] Six secrets and `ASC_APP_APPLE_ID` added

Testing
- [ ] Proof run green and build visible in TestFlight
- [ ] Purchase matrix passed on a real iPhone, recorded on #399
- [ ] Device checks passed, recorded on #843
- [ ] Checked on an iPad

Listing
- [ ] Name, subtitle, description, keywords, support URL, copyright
- [ ] iPhone (Dynamic Island, medium display) and iPad 13-inch screenshots
- [ ] Categories and content rights
- [ ] Privacy policy URL and App Privacy answers published
- [ ] Age rating answered
- [ ] Price Free, countries chosen, Mac and Vision Pro unticked
- [ ] Review notes, demo login and contact details
- [ ] Demo server reachable from outside

Submission
- [ ] Release build selected, version numbers match
- [ ] In-app purchase added to the same submission
- [ ] Submitted, and the outcome recorded on #842

## 25. How this maps to issue 842

#842 lists what both stores need before the first submission. This guide
answers its Apple side. Each item still has to be done by the owner in the
store account, so #842 stays open until then.

| #842 item | Where |
| --- | --- |
| Reviewers can get in: a demo server, with its address and a login in the review notes | Sections 12 and 17 |
| The notes explain both modes, where the purchase is and how to restore it | Section 17, draft notes |
| Listing text says standalone mode is a paid unlock | Section 13.1, Description |
| Screenshots show the app in use, not the connect or sign-in screen | Section 13.3 |
| Age rating answered | Section 15 |
| Support address works | Sections 2 and 13.1 |
| Apple: notes list what makes this more than a website (4.2) | Section 17, draft notes and the guideline table |
| Apple: privacy answers include purchase history | Section 14 |
| Apple: encryption question answered | Section 8.2. The answer itself is the owner's decision |
| Google: Data safety form, including the data deletion questions | Not covered. This guide is Apple-only. It needs a Google Play guide of its own |
| Google: privacy policy address entered | Not covered, for the same reason. The address to use is the one in section 8.5 |

For the items shared by both stores, the content prepared here (demo login,
review notes, listing text, screenshots' subject matter, support address) can
be reused on Google Play, but the Play Console's fields, sizes and questions
differ and are not described in this guide.
