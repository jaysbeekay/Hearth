# iOS builds and TestFlight

`.github/workflows/ios-testflight.yml` builds the Capacitor shell, signs it for
App Store distribution and uploads it to TestFlight.

## When it runs

| Trigger | Builds a signed IPA | Uploads to TestFlight |
| --- | --- | --- |
| Push of a `v*` tag | Yes | Yes |
| Manual run (Actions → Build iOS and upload to TestFlight) against a `v*` tag | Yes | Yes |
| Manual run against a branch | Yes | Only if **Upload to TestFlight** is ticked |

**Expected failure until it is configured.** Until the secrets and variable below exist,
every pushed `v*` tag starts a run that fails at its first step ("Require
signing and App Store Connect secrets") and lists the missing names. With
the secrets in place, a red run on a tag is a real failure and needs looking
at.

**Part of the release.** The proof run reached TestFlight on 29 December 2026
(version 0.23.0, build 20261229.81444), so this workflow is now one of the
builds `release.yml`'s `artifacts` job starts and waits for, in the
`workflows=(…)` array beside Docker and Android. A tag created by running
`release.yml` from the Actions tab gets its iOS build started for it, and a
failed iOS build fails the release run, with a link to the failed run in its
summary. The GitHub Release, the Docker image and the Android files are
published by their own runs and are not undone by a failed iOS build.

That job's `timeout-minutes` must stay at 90 or more, since the iOS job has a
45-minute timeout plus macOS runner queueing.

**If only the iOS build failed.** GitHub sometimes has no macOS runner free
and cancels the run after about 15 minutes in the queue, before any step
runs. Start it again by hand: Actions → Build iOS and upload to TestFlight →
Run workflow, with "Use workflow from" set to the tag. The release run stays
red, but the build reaches TestFlight. Its two "Verify" steps still ran, so
they show whether Docker and Android were published. Don't re-run the release
run's `artifacts` job to turn it green: on a release made from the Actions tab
it would start all three builds again.

Tag runs use the `release` GitHub environment, like the Android and Docker
jobs. Keep the iOS secrets at repository level until the proof run from `main`
(below) has passed, because a run from a branch can't read environment
secrets. After that you can move them into `release`.

The signed IPA is also kept as a workflow artifact for 30 days. It is not
attached to the public GitHub Release: an App Store–signed IPA can't be
installed outside TestFlight or the App Store.

## Versioning

The committed Xcode project stays at version 1.0, build 1 for local work. The
workflow stamps the App target's Release configuration at build time only:

- **Version** (`CFBundleShortVersionString`, `MARKETING_VERSION`): the tag
  without its `v`, e.g. `v0.20.0` → `0.20.0`. A pre-release suffix is dropped
  (`v0.20.0-rc.1` → `0.20.0`), because Apple accepts at most three
  dot-separated integers. On a manual run against a branch it comes from
  `package.json`.
- **Build** (`CFBundleVersion`, `CURRENT_PROJECT_VERSION`): a UTC timestamp,
  `<YYYYMMDD>.<HHMMSS>` with the time's leading zeros dropped, e.g.
  `20261031.140501` or `20261031.90501`. It only ever increases, so re-running
  a failed upload, moving or re-cutting a tag, or a manual run never collides
  with or sorts below a build App Store Connect has already seen. A build
  uploaded by hand from Xcode with a small number (e.g. `1`) sorts below these
  and doesn't conflict, but don't hand-upload a build number above today's
  timestamp.

  Runs share one concurrency group, so only one iOS build runs at a time and
  two tags pushed together never get the same timestamp. GitHub keeps at most
  one run waiting in that group, so if three or more are queued, the older
  waiting run is cancelled. Re-run it from the Actions tab.

### Pre-release tags

Every `v*` tag is uploaded as a new build of its base version:
`v0.20.0-rc.1`, `v0.20.0-rc.2` and `v0.20.0` all become builds of 0.20.0, in
that order. That is how TestFlight is meant to be used: testers get each
candidate, and you submit the build from the final tag for App Store review.
Once a version has been released on the App Store, App Store Connect rejects
further uploads of it, so a late `-rc` of an already-released version fails at
the upload step. Bump the version instead.

## Signing

The project uses automatic signing with an Apple Development certificate for
local Xcode work. In CI the workflow switches only the App target's Release
configuration to manual signing with an **Apple Distribution** certificate and
an **App Store Connect** provisioning profile for `com.cjak.hearth` (team
`NANJZZ9DQR`). Swift Package targets are left alone. The certificate is
imported into a temporary keychain that is deleted at the end of the job.

## Secrets to add

Add these under **Settings → Secrets and variables → Actions → New repository
secret** in `jaysbeekay/Hearth`. Never paste their values into issues, PRs or
chat. The workflow fails before doing any work if any are absent, and fails
right after importing them if the certificate doesn't match the profile, the
profile has expired, or the profile is missing an entitlement the app declares.

| Secret | What it is |
| --- | --- |
| `IOS_DIST_CERT_P12_BASE64` | Apple Distribution certificate and its private key, exported as `.p12`, base64-encoded |
| `IOS_DIST_CERT_PASSWORD` | The password you set when exporting that `.p12` |
| `IOS_PROVISIONING_PROFILE_BASE64` | App Store Connect distribution profile for `com.cjak.hearth`, base64-encoded |
| `ASC_API_KEY_ID` | App Store Connect API key ID (10 characters) |
| `ASC_API_ISSUER_ID` | App Store Connect issuer ID (a UUID shown above the keys list) |
| `ASC_API_KEY_P8_BASE64` | The downloaded `AuthKey_<KEY_ID>.p8` file, base64-encoded |

Uploading also needs one **repository variable** (Settings → Secrets and
variables → Actions → Variables tab → New repository variable). It isn't
secret, so it doesn't go in the secrets list:

| Variable | What it is |
| --- | --- |
| `ASC_APP_APPLE_ID` | The app's numeric Apple ID: App Store Connect → the app → App Information → Apple ID (e.g. `1234567890`), not your account email |

### 1. Apple Distribution certificate (`.p12`)

1. On a Mac, open Xcode → Settings → Accounts, select the team, click
   **Manage Certificates…**, then **+ → Apple Distribution**. (Or create one at
   developer.apple.com → Certificates, Identifiers & Profiles → Certificates.)
2. In Keychain Access, find **Apple Distribution: … (NANJZZ9DQR)** under My
   Certificates, expand it to check the private key is there, right-click →
   **Export…**, save as `.p12` and set a strong password.
3. `base64 -i Distribution.p12 | pbcopy`, then paste into
   `IOS_DIST_CERT_P12_BASE64`. Put the password in `IOS_DIST_CERT_PASSWORD`.

### 2. Provisioning profile

1. developer.apple.com → Certificates, Identifiers & Profiles → Profiles →
   **+**.
2. Choose **App Store Connect** (under Distribution), App ID
   `com.cjak.hearth`, and the certificate from step 1.
3. Download the `.mobileprovision`, then
   `base64 -i Hearth_AppStore.mobileprovision | pbcopy` into
   `IOS_PROVISIONING_PROFILE_BASE64`.

The workflow refuses a profile for a different App ID, and an Ad Hoc or
development profile.

The profile must also cover every capability in the app's entitlements. If
`ios/App/App/App.entitlements` exists (iCloud Documents, container
`iCloud.com.cjak.hearth`), first enable **iCloud** with that container on the
`com.cjak.hearth` identifier (Identifiers → the App ID → Capabilities). Then
generate or regenerate the profile, because a profile made before a capability
was added won't include it, and archiving will fail. A profile is tied to its
certificate, so regenerate it whenever the certificate is renewed (yearly) and
update both secrets.

### 3. App Store Connect API key

1. App Store Connect → Users and Access → Integrations → App Store Connect API
   → Team Keys → **+**. Name it e.g. `GitHub Actions TestFlight`, role
   **App Manager** (enough to upload builds; Admin is not needed).
2. Download the `.p8`. Apple only lets you download it once.
3. Copy the **Key ID** into `ASC_API_KEY_ID` and the **Issuer ID** into
   `ASC_API_ISSUER_ID`.
4. `base64 -i AuthKey_XXXXXXXXXX.p8 | pbcopy` into `ASC_API_KEY_P8_BASE64`.

### 4. App Apple ID

Once the app record exists (see "Before the first upload"), copy its Apple ID
from App Store Connect → the app → App Information into the
`ASC_APP_APPLE_ID` repository variable.

### How the upload works

The upload step runs `xcrun altool --upload-package` with the API key.
Apple's App Store Connect help still lists altool as a supported way to
upload builds; only its older `--upload-app` command is deprecated. The step
passes `--apple-id` because altool, since Xcode 26, can otherwise send the build to
a different app whose bundle ID shares the same prefix, a problem Apple has
confirmed. Since Xcode 26, altool has also been reported to exit successfully
after a failed upload, so the step reads altool's JSON result as well and
fails if it reports errors or isn't valid JSON. If Apple drops altool
uploads, the fallback is the Transporter command-line tool with the same API
key.

## Before the first upload

- **Prove the pipeline once.** After adding the secrets and merging, run the
  workflow manually from `main` with **Upload to TestFlight** ticked. That
  exercises the macOS runner, archive, signing, export, upload and App Store
  Connect processing end to end with the `package.json` version, without
  cutting a tag. Check:
  - the run is green and the build appears under the app's TestFlight tab
    once processing finishes;
  - its version and build number are what the run logged;
  - the upload step's altool JSON output reports success;
  - the entitlements App Store Connect shows for the build match the app,
    including iCloud if #500 has merged;
  - the export-compliance question, if asked, is answered;
  - re-running the job uploads a second build with a higher number.

  This passed on 29 December 2026, and the workflow has joined `release.yml`
  (see "Part of the release" above).

- The app record for `com.cjak.hearth` must exist in App Store Connect (My
  Apps → **+** → New App). Uploads to a bundle ID with no app record fail.
- **Export compliance.** `Info.plist` has no `ITSAppUsesNonExemptEncryption`
  key, so App Store Connect asks the encryption question on every build and
  the build waits in TestFlight under "Missing Compliance" until it is
  answered. Once you have decided the answer for Hearth (standalone mode
  encrypts its local SQLite database), adding the key to `Info.plist` makes
  this automatic.
- TestFlight processing takes several minutes after the upload step finishes;
  the build then appears under the app's TestFlight tab.

## Rollback

- **A bad build in TestFlight:** expire it in App Store Connect (the app →
  TestFlight → the build → Expire Build). Nothing reaches the App Store until
  you submit a build for review yourself.
- **The pipeline is blocking releases**: remove
  `ios-testflight.yml` from the `artifacts` job's `workflows` array. Docker and
  Android releases then go ahead without it.
- **Turn it off entirely:** disable the workflow (Actions → Build iOS and upload
  to TestFlight → ⋯ → Disable workflow), or delete the file.

## Runner

The job runs on GitHub's `xcode-27` image (macOS 27 on Apple silicon, Xcode 27,
iOS 27 SDK). From April 2027 App Store Connect only accepts uploads built with
the iOS 27 SDK; a build made with Xcode 26 gets the warning ITMS-90725 until
then. The `macos-26` image, which `macos-latest` still points to, has Xcode 26
only, so it can't be used. The pull request check (`ios-check.yml`) runs on the
same image.

The workflow uses the image's default Xcode, which GitHub moves forward within
Xcode 27 as it updates the image. The **Show Xcode version** step logs what the
runner actually used. For Xcode 28, GitHub is expected to publish a new image
label; check the
[runner images list](https://github.com/actions/runner-images#available-images)
and change the `runs-on` line in both workflows.
