# Mobile app: true push (#1082)

In connected mode the app can take Reminders as real push notifications, so
one arrives when it's due even if the app hasn't been opened since a date
moved. It is off in any build that isn't set up for it, and that build keeps
scheduling Reminders on the phone (see Notifications in the README).

## How it works

```
Hearth server ──(Web Push, encrypted)──> relay ──> APNs or FCM ──> phone
```

- "Notify this phone" has the app register with Apple or Google and make a
  Web Push key pair. The phone is then saved on the server as an ordinary
  push device of that member, the same as a browser. Its address is the
  relay's, with the phone's push token in the path.
- The server encrypts each Reminder to the phone's public key (RFC 8291), as
  it does for a browser, and posts it to the relay. Nothing on the server is
  specific to the app.
- The relay (`relay/`, see its README) passes the ciphertext to Apple or
  Google. It can't read it, and it stores nothing.
- The app decrypts it with a private key that never leaves the phone: the
  Keychain on iOS, sealed with an Android Keystore key on Android.

Turning push on cancels the Reminders scheduled on the phone, so none shows
twice. Turning it off, signing out, or another member signing in removes the
phone's keys, and the sign-in page drops the server's row as it does for a
browser.

## What each party can see

| Party | Sees |
| --- | --- |
| The relay | The phone's push token, the sending server's address, ciphertext, and when |
| Apple or Google | The push token, ciphertext, and when |
| The phone | The Reminder, only for the member push was turned on for |

A Reminder for another member, or one the phone can't decrypt, shows as
"Hearth reminder. Open Hearth to see it." with nothing of the household's.

## Known limits

- **iPhone, app closed:** a Reminder shows as "Hearth reminder. Open Hearth
  to see it." and opens its record when tapped. Showing its text on arrival
  needs a notification service extension, which is a separate change: it adds
  a second app target with its own provisioning profile.
- **Android:** shows the Reminder's text on arrival. The lock screen shows
  that there is a Reminder, not what it says.
- Standalone mode has no server, so none of this applies to it.
- Nothing here has been checked on a real phone yet.

## Setting up a build

A build offers push only when everything below is in place. Leave any of it
out and the app behaves as before.

### 1. Run the relay

See `relay/README.md`. It needs an https address, the APNs key and the
Firebase service account.

### 2. iPhone

1. In the Apple Developer account, enable Push Notifications for the app ID
   `com.cjak.hearth`, and create an APNs auth key (`.p8`). The key, its key
   ID and the team ID go to the relay, never into the app.
2. In Xcode, add the Push Notifications capability to the App target. That
   creates `App.entitlements` with `aps-environment`; commit it. The
   TestFlight workflow checks the provisioning profile grants every
   entitlement in that file, so regenerate the profile afterwards.
3. Build with `HEARTH_PUSH_RELAY_URL` set to the relay's address, for example
   `xcodebuild ... HEARTH_PUSH_RELAY_URL=https://push.example.com`. In an
   `.xcconfig` file `//` starts a comment, so write it there as
   `https:/$()/push.example.com`.

Development builds get tokens for Apple's sandbox, so a relay serving them
needs `APNS_HOST=api.sandbox.push.apple.com`. One relay serves one of the two.

### 3. Android

1. Create a Firebase project, add an Android app with the package name
   `com.cjak.hearth`, and download `google-services.json` to `android/app/`.
   Don't commit it to a public repository if you'd rather keep the project
   IDs private; CI can write it from a secret.
2. Create a service account key for the project with the Firebase Cloud
   Messaging API (v1) enabled. That JSON goes to the relay, never into the
   app.
3. Build with the environment variable `HEARTH_PUSH_RELAY_URL` set to the
   relay's address.

Firebase Messaging is compiled into every build, but it makes no push token
and contacts nothing until a member turns push on in a configured build.

## Code

- Server pages: `src/lib/nativePush.ts`, `src/components/NativePushToggle.tsx`
- iPhone: `ios/App/App/HearthPushPlugin.swift`, `PushCrypto.swift`
- Android: `HearthPushPlugin.java`, `HearthPushService.java`, `PushStore.java`,
  `PushCrypto.java`
- Relay: `relay/`
