# The phone app opens http:// to home network IP addresses, after a warning

The phone app accepted plain `http://` only for `localhost`, `.local` and `.home.arpa` names. Many home servers have none of those names and no certificate, and are reached at an address such as `http://192.168.1.20:3000`, which the app refused. We decided to allow `http://` to home network IP addresses too: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` and `fc00::/7` (#799). Every other address still needs `https://`.

## The threat considered

Traffic over `http://` is unencrypted. Others on the same network could read it, passwords and documents included. The app can't remove that risk, so before it opens such an address it says so, with Cancel as the main button. The answer is good for that one connection, to that address and port, and is not remembered (it is stored only until that connection starts, and lapses after a minute): `192.168.1.20:3000` is the same text at home, in a café or on a neighbour's wifi, so a remembered answer would let the app reconnect without a word wherever some device holds that address. Each time the app starts on such an address it asks again. HTTPS stays the advice in `docs/self-hosting.md`, and an address typed without a prefix still tries `https://` first. The app never switches to `http://` by itself, and a server can't make it: a page or redirect to `http://` at a home network IP address opens only if its address and port are the saved server's.

The warning is shown when the app connects, not while it stays open. If a phone carries an open page to another network, that page's next request goes to whatever device holds the address there. We accept this: reacting to each change of network would interrupt ordinary use, such as moving between wifi and mobile data.

## How it is enforced

- **One rule, three copies**: `ios-shell/www/app.js`, `ServerUrlRules.swift` and `ServerUrlRules.java`. All three run `tests/fixtures/server-address-cases.json`. Change the rule there first.
- **Only the usual spelling counts.** `3232235796`, `0xc0a80114`, `192.168.1.020` and `192.168.1.20.` can all mean a home address to a browser, but parsers disagree about such forms, so they are refused. So are IPv4 addresses written inside IPv6 ones, and IPv6 zone ids.
- **Link-local addresses** (`169.254.0.0/16`, `fe80::/10`) stay refused: they aren't how a home server is normally reached.
- **iOS** App Transport Security takes address ranges, so `Info.plist` lists the four ranges and `home.arpa`, and iOS itself refuses `http://` to public addresses, redirects included. iOS 16 doesn't check IP addresses at all, before or after this change. There `ServerUrlRules.swift` alone decides, for the saved server and for each page; images and other resources of a page are limited to the server by the Content-Security-Policy of Hearth's pages.
- **Android's** network security config takes names and single addresses, not ranges. The only setting that works allows `http://` to any address. `ServerUrlRules.java` therefore refuses the rest: when a server is saved, and in `MtlsWebViewClient` for each page, page redirect and resource. Android doesn't tell the app about a WebSocket, or about a redirect of a resource or of a submitted form, and it no longer refuses `http://` from native code outside the web view. Hearth's own pages limit the first three to their own server with their Content-Security-Policy, and Android blocks `http://` resources on an `https://` page.

## Considered Options

- **Keep refusing** (the status quo). Rejected: it leaves people who can't set up a certificate or a local name without the app, though the same server opens in the phone's browser.
- **Allow it without a warning, as for `.local` names.** Rejected: an address says nothing about being unencrypted, and the person should choose it knowingly.
- **Allow `http://` to any address.** Rejected: over the internet, the traffic crosses networks the person knows nothing about.
