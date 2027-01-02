# The phone app doesn't offer passkeys

A phone only lets an app use a passkey for a domain that is tied to the app. An iPhone app lists those domains when it is built, and every household runs Hearth on its own domain, so one store app can't list them all. Today, adding a passkey in connected mode fails on both phones, with a misleading message. We decided to hide passkeys in both phone apps, on the sign-in page and where they are added, and to say they work in a browser (#1176). Passwords and two-factor codes still work in the app, and browsers keep passkeys, on phones too.

## Considered Options

- **Offer them on Android only.** Android might manage it if each server published a file naming the app. Rejected: the two apps would differ, every household would depend on one more piece of server setup, and we haven't shown that it works.
- **Ask Apple for the web browser entitlement**, which lets an app use passkeys on any domain. Rejected: it is meant for web browsers, and Hearth opens one server.
- **Sign in through the phone's browser and hand the session to the app.** Rejected for now: it adds a new way to pass a signed-in session between apps, which needs its own security design. It is the option to look at first if passkeys in the app are wanted later.

## Consequences

- A member who signs in only with a passkey needs their password to use the phone app.
- App lock is not a replacement: it locks the app on one phone and doesn't sign in to the server.
