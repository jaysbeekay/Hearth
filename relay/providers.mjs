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

/** Calls `make` again only once what it last made is older than `maxAgeMs`. */
export function cached(make, maxAgeMs, now = Date.now) {
  let value = null;
  let madeAt = 0;
  return async () => {
    if (value === null || now() - madeAt > maxAgeMs) {
      value = await make();
      madeAt = now();
    }
    return value;
  };
}

/**
 * Sends through APNs with a provider token (a .p8 key). `topic` is the app's
 * bundle id. APNs wants the token reused for 20 to 60 minutes.
 */
export function apnsSender({ keyPem, keyId, teamId, topic, host = "api.push.apple.com", timeoutMs = 10_000 }) {
  const key = createPrivateKey(keyPem);
  const bearer = cached(() => jwt({ alg: "ES256", kid: keyId }, { iss: teamId, iat: Math.floor(Date.now() / 1000) }, key), 40 * 60 * 1000);
  let session = null;
  const connect = () => {
    if (session && !session.closed && !session.destroyed) return session;
    session = http2.connect(`https://${host}`);
    // An idle connection APNs closed: the next push opens another.
    session.on("error", () => {});
    return session;
  };
  return async ({ token, ciphertext, ttl }) => {
    const authorization = `bearer ${await bearer()}`;
    return new Promise((resolve, reject) => {
      const request = connect().request({
        ":method": "POST",
        ":path": `/3/device/${token}`,
        authorization,
        "apns-topic": topic,
        "apns-push-type": "alert",
        "apns-expiration": String(Math.floor(Date.now() / 1000) + ttl),
      });
      let status = 0;
      let body = "";
      request.setTimeout(timeoutMs, () => request.close(http2.constants.NGHTTP2_CANCEL));
      request.on("response", (headers) => (status = Number(headers[":status"])));
      request.setEncoding("utf8");
      request.on("data", (chunk) => (body += chunk));
      request.on("error", reject);
      request.on("close", () => {
        try {
          if (!status) throw new Error("APNs didn't answer");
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
export function fcmSender({ serviceAccount, fetch = globalThis.fetch, timeoutMs = 10_000 }) {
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
    return (await response.json()).access_token;
  }, 50 * 60 * 1000);
  return async ({ token, ciphertext, ttl }) => {
    const response = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
      method: "POST",
      headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
      body: fcmMessage(token, ciphertext, ttl),
      signal: AbortSignal.timeout(timeoutMs),
    });
    return fcmOutcome(response.status, await response.text());
  };
}
