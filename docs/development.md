# Developing and releasing Hearth

[Back to the README](../README.md)

## Tech stack

Next.js (App Router) + TypeScript, Prisma 7 (SQLite via `@prisma/adapter-libsql`),
NextAuth v5 (credentials + JWT sessions), Tailwind CSS v4, Zod, node-cron.

## Running locally

Requires Node.js 22.19+ (the Docker image uses Node 26).

```bash
npm install
cp .env.example .env
# generate a secret and put it in .env as AUTH_SECRET
openssl rand -base64 32

npx prisma migrate deploy
npm run dev
```

Open <http://localhost:3000> — you'll be sent to `/setup` to create the first
(admin) account. Additional household members can be added from Settings once
you're signed in.

## Releasing

Releases follow [Semantic Versioning](https://semver.org/), starting at
`0.1.0`, and are tracked in [`CHANGELOG.md`](../CHANGELOG.md) under
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) conventions.

To cut a release:

1. Move the relevant entries from `## [Unreleased]` in `CHANGELOG.md` into a
   new `## [x.y.z] - YYYY-MM-DD` section (bump major for breaking changes,
   minor for features, patch for fixes), and bump `"version"` in
   `package.json` to match. In the same PR, add a short release note at
   `docs/releases/vx.y.z.md`: a few plain bullets for what's new, the main
   fixes and anything a self-hoster must do when upgrading. Merge this to
   `main`.
2. Cut a test release (`x.y.z-rc.N`, in the same two ways as step 3) and run the
   [device checklist](mobile/release-device-checklist.md) on an iPhone and an
   Android phone.
3. Cut the tag on the commit the test release was cut from. If `main` has moved
   on since, tag that commit locally, or cut a new test release and run the
   checklist again. Either:
   - locally: `git tag vx.y.z <commit> && git push origin vx.y.z`, or
   - from GitHub Actions: run `release.yml` manually (Actions → Create
     GitHub Release → Run workflow) against `main` with `version` set to
     `x.y.z`. This creates the tag for you, which is useful when a local
     push to the tag isn't possible (e.g. restricted environments).

Cutting the tag creates `release.yml`'s GitHub Release, named `vx.y.z`. Its
body is the short note from `docs/releases/vx.y.z.md`, followed by a link to
the full `CHANGELOG.md` section. If there is no note, the workflow warns and
falls back to the whole CHANGELOG section plus GitHub's generated PR list.

`docker-publish.yml` builds and pushes the image to Docker Hub as
[`jaysbeekay/hearth`](https://hub.docker.com/r/jaysbeekay/hearth), tagged
`vx.y.z` (and `latest`, when it is the highest stable release), whenever a `vx.y.z` git tag is pushed — it does
**not** run on an ordinary push to `main`, so `:latest` only ever moves on a
real release. A tag created via `release.yml`'s manual dispatch (rather
than a `git push` of the tag) doesn't trigger tag-push workflows by itself —
GitHub Actions doesn't fire push-triggered workflows for refs created by its
own token (this is why v0.19.2 had no Docker image or Android build). So in
that case `release.yml` dispatches `docker-publish.yml`,
`android-build.yml` and `ios-testflight.yml` against the new tag itself (it has `actions: write` for
this). Pushing the tag locally needs no extra step.

Either way, `release.yml`'s `artifacts` job then waits for the three builds to
finish and checks that the signed `app-release.apk`/`app-release.aab` are
attached to the Release and that `jaysbeekay/hearth:vx.y.z` is on Docker Hub.
A green release run means the artifacts were published; if a build fails, the
release run fails too and its summary links the failed run.

`release.yml` only runs from `main` (manual dispatch) or a pushed `v*` tag,
and validates the version as `x.y.z` or, for a test release, `x.y.z-rc.N`
(N from 1 to 98). A test release is marked as a pre-release on GitHub, so it is
never shown as the latest one, and Docker `latest` doesn't move. Its Android
version code is lower than the final version's, so Google Play accepts both
(`scripts/release-version.sh` works the code out). Any other `v*` tag stops all
four tag workflows before they publish anything.

`android-build.yml` signs **only tag runs** (`refs/tags/v*`) and only if the
signing secrets exist; it then attaches the signed APK/AAB to the release. A
tag run with no signing secrets fails on purpose rather than publish an
unsigned build. If the `PLAY_SERVICE_ACCOUNT_JSON` secret is set, a tag run
also uploads the signed AAB to Google Play's **internal testing** track;
promoting it to closed testing or production is done in the Play Console.
Without the secret that step is skipped. While the Play app is still a draft
(its setup isn't finished, or nothing is published yet) the Play API takes
draft releases only, so set the repository variable `PLAY_RELEASE_STATUS` to
`draft` until then. Google Play takes each version code once, so building
the same tag a second time after a successful upload fails at this step.
That is expected: the APK/AAB are already attached to the release by then.
Any other ref (a branch dispatch, for instance) builds
**unsigned** artifacts, named `hearth-release-apk-unsigned` /
`hearth-release-aab-unsigned`, kept for 7 days. Docker `latest` only moves
when the tag is the highest stable release.

**Re-running an old tag does not pick up fixes.** A workflow run on a tag uses
that tag's own copy of the workflow files, so re-running a release whose
workflows were broken (such as v0.19.2) fails the same way. Cut a new patch
release instead (v0.20.0 was the first built this way).

`android-check.yml` runs the Gradle/R8 release build on pull requests that
touch Android inputs (and weekly, opening an issue if it fails), so breakage
shows up before release.

**One-time owner setup for the `release` environment.** The signing and
Docker Hub jobs run in a GitHub environment named `release` on tag runs:

1. Settings -> Environments -> New environment: `release`.
2. Deployment branches and tags -> Selected branches and tags -> add a tag
   rule `v*`, so only release tags can read its secrets.
3. Move `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`,
   `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `DOCKERHUB_USERNAME` and
   `DOCKERHUB_TOKEN` into the environment's secrets (and add
   `PLAY_SERVICE_ACCOUNT_JSON` there, if you use the Google Play upload), along with the iOS
   signing and App Store Connect secrets once the first iOS proof run (from
   `main`) has passed — see the iOS doc below.
4. Delete the repository-level copies of those secrets.

Until step 4 the jobs keep working from repo-level secrets. Once done, a
manual `docker-publish.yml` dispatch from `main` can no longer log in to
Docker Hub; run it against a tag.

`ios-testflight.yml` signs the Capacitor shell and uploads it to TestFlight
on every pushed `v*` tag, pre-releases included, with the version taken from
the tag (an `-rc.N` suffix is dropped); a green run
means App Store Connect accepted the upload (processing then takes a few
minutes). It is part of `release.yml`'s `artifacts` job, so a failed iOS
build fails the release run, and a tag created by `release.yml`'s dispatch
gets its iOS build started for it.
See [`docs/deployment/ios-testflight.md`](deployment/ios-testflight.md)
for the signing and App Store Connect secrets it needs.
For everything else between here and a live App Store listing (enrolment,
the app record, the listing, review and release), see
[`docs/deployment/app-store.md`](deployment/app-store.md).
