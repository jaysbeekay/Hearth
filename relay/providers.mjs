// The two push services, as the relay calls them. Kept apart from relay.mjs
// so that file has no network in it.
import { createPrivateKey, sign } from "node:crypto";
import http2 from "node:http2";
import { apnsOutcome, apnsPayload, fcmMessage, fcmOutcome } from "./relay.mjs";

const b64 = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

/** A signed JWT. ES256 for APNs, RS256 for Google. */
export function jwt(header, claims, key) {
  const input = `${b64(header)}.${b64(claims)}`;
  const signature = sign("sha256", Buffer.from(input), header.alg === "ES256" ? { key, dsaEncoding: "ieee-p1363" } : key);
  return `${input}.${signature.toString("base64url")}`;
}

/**
 * Calls `make` again only once what it last made is older than `maxAgeMs`.
 * Callers that arrive while it is being made share the one call, a failure
 * isn't kept, and `forget()` drops what it holds.
 */
export function cached(make, maxAgeMs, now = Date.now) {
  let pending = null;
  let madeAt = 0;
  const get = () => {
    if (!pending || now() - madeAt > maxAgeMs) {
      madeAt = now();
      const made = Promise.resolve().then(make);
      pending = made;
      made.catch(() => {
        if (pending === made) pending = null;
      });
    }
    return pending;
  };
  get.forget = () => {
    pending = null;
  };
  return get;
}

/** Shorter than the 10 seconds a Hearth server waits, so it hears the relay's answer and doesn't send twice. */
const UPSTREAM_TIMEOUT_MS = 6000;
const IDLE_CLOSE_MS = 60_000;

/**
 * Sends through APNs with a provider token (a .p8 key). `topic` is the app's
 * bundle id. APNs wants the token reused for 20 to 60 minutes.
 */
export function apnsSender({ keyPem, keyId, teamId, topic, host = "api.push.apple.com", timeoutMs = UPSTREAM_TIMEOUT_MS, connectTo = http2.connect }) {
  const key = createPrivateKey(keyPem);
  const bearer = cached(() => jwt({ alg: "ES256", kid: keyId }, { iss: teamId, iat: Math.floor(Date.now() / 1000) }, key), 40 * 60 * 1000);
  let session = null;
  const connect = () => {
    if (session && !session.closed && !session.destroyed) return session;
    const opened = connectTo(`https://${host}`);
    // An idle connection APNs closed: the next push opens another.
    opened.on("error", () => {});
    // A connection left idle can be dropped on the way without either end
    // hearing of it, and the next push would be lost on it. So it is closed
    // after a minute with nothing sent.
    opened.setTimeout(IDLE_CLOSE_MS, () => opened.close());
    // A request's own timeout doesn't start until the connection is up, so a
    // connection that stalls (TLS that never finishes) gets a limit of its
    // own. Destroyed, not closed: nothing on it can have been answered.
    const stalled = setTimeout(() => {
      if (session === opened) session = null;
      opened.destroy(new Error("APNs didn't connect"));
    }, timeoutMs);
    opened.once("connect", () => clearTimeout(stalled));
    opened.once("close", () => clearTimeout(stalled));
    session = opened;
    return session;
  };
  return async ({ token, ciphertext, ttl }) => {
    const authorization = `bearer ${await bearer()}`;
    return new Promise((resolve, reject) => {
      const used = connect();
      const request = used.request({
        ":method": "POST",
        ":path": `/3/device/${token}`,
        authorization,
        "apns-topic": topic,
        "apns-push-type": "alert",
        // 0 is APNs's "try once, don't store"; otherwise the time to give up at.
        "apns-expiration": ttl > 0 ? String(Math.floor(Date.now() / 1000) + ttl) : "0",
      });
      let status = 0;
      let body = "";
      request.setTimeout(timeoutMs, () => {
        request.close(http2.constants.NGHTTP2_CANCEL);
        // No answer can mean a connection that died without saying so, so
        // later pushes open another. Pushes already on this one are left to
        // finish: `close` waits for them.
        if (session === used) session = null;
        used.close();
      });
      request.on("response", (headers) => (status = Number(headers[":status"])));
      request.setEncoding("utf8");
      request.on("data", (chunk) => (body += chunk));
      request.on("error", reject);
      request.on("close", () => {
        try {
          if (!status) throw new Error("APNs didn't answer");
          // A refused provider token: sign a new one for the next push.
          if (status === 403) bearer.forget();
          resolve(apnsOutcome(status, body));
        } catch (error) {
          reject(error);
        }
      });
      request.end(apnsPayload(ciphertext));
    });
  };
}

/** Sends through FCM's v1 API with a Firebase service account. */
export function fcmSender({ serviceAccount, fetch = globalThis.fetch, timeoutMs = UPSTREAM_TIMEOUT_MS / 2 }) {
  const { client_email: email, private_key: privateKey, project_id: project } = serviceAccount;
  const key = createPrivateKey(privateKey);
  const accessToken = cached(async () => {
    const iat = Math.floor(Date.now() / 1000);
    const assertion = jwt(
      { alg: "RS256", typ: "JWT" },
      { iss: email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat, exp: iat + 3600 },
      key,
    );
    const response = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`Google sign-in ${response.status}`);
    const token = (await response.json()).access_token;
    if (!token) throw new Error("Google sign-in gave no access token");
    return token;
  }, 50 * 60 * 1000);
  return async ({ token, ciphertext, ttl }) => {
    const response = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
      method: "POST",
      headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
      body: fcmMessage(token, ciphertext, ttl),
      signal: AbortSignal.timeout(timeoutMs),
    });
    // A refused access token: sign in again for the next push.
    if (response.status === 401) accessToken.forget();
    return fcmOutcome(response.status, await response.text());
  };
}
