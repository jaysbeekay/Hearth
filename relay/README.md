# Hearth push relay

Passes encrypted Reminders from self-hosted Hearth servers on to the phone
app through Apple's (APNs) and Google's (FCM) push services (#1082).

Apple and Google take pushes only from whoever holds the app's own keys, and
those keys can't be handed to every self-hosted server. So the people who
publish the app run this relay, and the app registers with its Hearth server
as an ordinary Web Push device whose endpoint is the relay:

```
https://<relay>/push/ios/<APNs device token>
https://<relay>/push/android/<FCM registration token>
```

The Hearth server needs no setting for it. It sends to that endpoint exactly
as it sends Web Push to a browser.

## What the relay can and can't see

- It receives a device token and ciphertext. The server encrypts each
  Reminder to keys that never leave the phone (RFC 8291, `aes128gcm`), so
  the relay can't read one. A push that isn't `aes128gcm` is refused.
- Nothing in a request says which household or server it is from, apart from
  the address it came from, which is used only for rate limiting.
- It stores nothing and logs no token or body: only that a push service
  refused something, and why.
- The VAPID `Authorization` header a Hearth server sends is not checked. A
  device token is the only thing needed to push to a device, as it is with
  APNs and FCM themselves; all anyone holding one can send is ciphertext the
  phone will fail to decrypt, within the rate limits.

## Answers

| Status | Meaning |
| --- | --- |
| 201 | Passed on to APNs or FCM |
| 400, 413, 415 | Empty, over 2800 bytes, or not `aes128gcm` |
| 404 | Unknown path or platform, or a malformed token |
| 410 | The push service says the token is unregistered (APNs `Unregistered`, FCM `UNREGISTERED`). The Hearth server drops the device |
| 429 | Over the per-device or per-sender limit |
| 502 | The push service refused or didn't answer within 6 seconds. Shows on the device in Hearth's Settings. This includes APNs `BadDeviceToken` and `DeviceTokenNotForTopic`, which a wrong `APNS_HOST` or `APNS_TOPIC` causes for every phone: answering 410 for them would make every server delete its devices |
| 503 | This relay has no keys for that platform |

## Settings

Set the keys for at least one platform. Each secret can be given inline or,
with `_FILE` added to the name, as the path of a file that holds it.

| Variable | Purpose |
| --- | --- |
| `APNS_KEY` / `APNS_KEY_FILE` | The APNs auth key (`.p8`, PEM text) |
| `APNS_KEY_ID` | That key's ID |
| `APNS_TEAM_ID` | The Apple Developer team ID |
| `APNS_TOPIC` | The app's bundle ID |
| `APNS_HOST` | `api.sandbox.push.apple.com` for development builds. Default `api.push.apple.com` |
| `FCM_SERVICE_ACCOUNT` / `FCM_SERVICE_ACCOUNT_FILE` | The Firebase service account JSON |
| `PORT` | Default 8080 |
| `TRUST_PROXY` | `true` when exactly one reverse proxy in front sets `X-Forwarded-For`. The last entry is used. With two proxies in a row every sender would share one limit |
| `PUSHES_PER_DEVICE_PER_HOUR` | Default 60 |
| `PUSHES_PER_SERVER_PER_HOUR` | Per sending address (per /64 for IPv6). Default 600 |

It must be served over https: a Hearth server refuses a push endpoint that
isn't. Put it behind a proxy or a host that terminates TLS.

## Running

```
docker build -f relay/Dockerfile -t hearth-push-relay relay
docker run -p 8080:8080 --env-file relay.env hearth-push-relay
```

or `node relay/server.mjs` (Node 22 or newer). `GET /health` answers `ok`.

Tests are in `tests/unit/push-relay.test.ts`.
