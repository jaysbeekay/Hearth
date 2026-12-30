// #1082: the push relay. A self-hosted Hearth server can't push to the store
// app: Apple and Google take pushes only from whoever holds the app's keys.
// So the phone registers with its server as a Web Push device whose endpoint
// is this relay, and the relay passes what it is sent on to APNs or FCM.
//
// It only ever sees a device token and ciphertext. The server encrypts each
// Reminder to keys that never leave the phone (RFC 8291, aes128gcm), so the
// relay can't read one, and nothing here says which household or server sent
// it. Nothing is stored.
import { isIP } from "node:net";

/** APNs allows 4096 bytes for the whole payload; base64 adds a third. */
export const MAX_BODY_BYTES = 2800;
/** Web Push's own default when the sender names none. */
const DEFAULT_TTL_S = 24 * 60 * 60;
const MAX_TTL_S = 28 * 24 * 60 * 60;

// APNs device tokens are hex; 32 bytes today, and Apple says not to assume it.
const IOS_TOKEN = /^[0-9a-f]{64,200}$/i;
// FCM registration tokens.
const ANDROID_TOKEN = /^[A-Za-z0-9_:-]{64,512}$/;

/**
 * At most `limit` hits per key in each window. It remembers at most `maxKeys`
 * keys, so made-up keys can't grow it without end: old ones are swept once a
 * minute at most, and while it is still full a new key takes the place of the
 * one whose window began longest ago. Filling it can then reset a count early,
 * but can't shut out a sender it hasn't seen.
 */
export function rateLimiter(limit, windowMs, now = Date.now, maxKeys = 50_000) {
  const hits = new Map();
  let sweptAt = 0;
  return (key) => {
    const at = now();
    if (hits.size >= maxKeys && at - sweptAt >= 60_000) {
      sweptAt = at;
      for (const [k, v] of hits) if (at - v.start >= windowMs) hits.delete(k);
    }
    const entry = hits.get(key);
    if (!entry || at - entry.start >= windowMs) {
      // Deleting first keeps the map in the order the windows began.
      hits.delete(key);
      if (hits.size >= maxKeys) hits.delete(hits.keys().next().value);
      hits.set(key, { start: at, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= limit;
  };
}

/** What a sender is limited by: its address, or its /64 when that is IPv6, since one host holds a whole /64. */
export function senderKey(ip) {
  if (!ip.includes(":") || ip.startsWith("::ffff:")) return ip;
  const [head, tail = ""] = ip.split("%")[0].split("::");
  const groups = head ? head.split(":") : [];
  const after = tail ? tail.split(":") : [];
  while (groups.length + after.length < 8) groups.push("0");
  return [...groups, ...after].slice(0, 4).join(":");
}

/** Some proxies write "address:port" or "[address]:port". */
function withoutPort(address) {
  if (isIP(address)) return address;
  const close = address.indexOf("]");
  const bare = address.startsWith("[") && close > 0 ? address.slice(1, close) : address.slice(0, Math.max(0, address.lastIndexOf(":")));
  return isIP(bare) ? bare : address;
}

/**
 * The caller's address. Behind a proxy (`trustProxy`) it is the last entry of
 * X-Forwarded-For, the one that proxy added: earlier entries are the caller's
 * own claim. That is right for exactly one proxy in front.
 */
export function clientIp(headers, remoteAddress, trustProxy) {
  const forwarded = trustProxy ? String(headers["x-forwarded-for"] ?? "").split(",").pop()?.trim() : "";
  return withoutPort(forwarded ?? "") || remoteAddress || "unknown";
}

/**
 * A request's body. One over the limit isn't kept: what comes back is only
 * long enough to be refused as too large, and the rest is read and dropped so
 * the answer can still be sent.
 *
 * @param {import("node:stream").Readable} request
 * @returns {Promise<Buffer>}
 */
export function readBody(request, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size <= maxBytes) chunks.push(chunk);
    });
    request.on("end", () => resolve(size > maxBytes ? Buffer.alloc(maxBytes + 1) : Buffer.concat(chunks)));
    request.on("error", () => resolve(Buffer.alloc(0)));
  });
}

/**
 * @typedef {{ token: string, ciphertext: string, ttl: number }} Push
 * @typedef {(push: Push) => Promise<"sent" | "gone">} Sender
 * @typedef {{ status: number, headers: Record<string, string>, body: string }} Answer
 */

/** @returns {Answer} */
const text = (status, message, headers = {}) => ({ status, headers: { "content-type": "text/plain; charset=utf-8", ...headers }, body: message });

/** A Web Push TTL header as whole seconds, within what the relay will hold a push for. */
export function ttlSeconds(value) {
  if (!/^\d{1,9}$/.test(String(value ?? ""))) return DEFAULT_TTL_S;
  return Math.min(Number(value), MAX_TTL_S);
}

/**
 * The relay's request handling, apart from the network.
 *
 * `send.ios` and `send.android` take ({ token, ciphertext, ttl }) and answer
 * "sent", "gone" (the push service says the token is dead) or throw.
 * A platform with no sender isn't configured, and answers 503.
 *
 * @param {{ send: { ios?: Sender, android?: Sender }, allowToken: (token: string) => boolean, allowIp: (ip: string) => boolean, log?: (line: string) => void }} options
 * @returns {(request: { method: string, path: string, headers: Record<string, string | string[] | undefined>, body: Buffer | null, ip: string }) => Promise<Answer>}
 */
export function createRelay({ send, allowToken, allowIp, log = () => {} }) {
  return async function handle({ method, path, headers, body, ip }) {
    if (method === "GET" && path === "/health") return text(200, "ok");
    const match = /^\/push\/(ios|android)\/([^/?#]+)$/.exec(path);
    if (!match) return text(404, "Not found");
    if (method !== "POST") return text(405, "Use POST", { allow: "POST" });
    const platform = match[1];
    const ios = platform === "ios";
    if (!(ios ? IOS_TOKEN : ANDROID_TOKEN).test(match[2])) return text(404, "Unknown device");
    // One spelling per iOS token (hex), so its case can't get it a second limit.
    const token = ios ? match[2].toLowerCase() : match[2];
    // Checked before anything is sent on, so a flood never reaches Apple or Google.
    if (!allowIp(senderKey(ip)) || !allowToken(token)) return text(429, "Too many pushes", { "retry-after": "3600" });
    if (String(headers["content-encoding"] ?? "").toLowerCase() !== "aes128gcm") {
      return text(415, "Only aes128gcm encrypted pushes are relayed");
    }
    if (!body || body.length === 0) return text(400, "Empty push");
    if (body.length > MAX_BODY_BYTES) return text(413, "Push too large");
    const sender = ios ? send.ios : send.android;
    if (!sender) return text(503, "This relay isn't set up for that platform");
    try {
      const outcome = await sender({ token, ciphertext: body.toString("base64url"), ttl: ttlSeconds(headers.ttl) });
      // 410 is what a Web Push service answers for a subscription that's gone;
      // the Hearth server drops the device on it.
      if (outcome === "gone") return text(410, "Device is no longer registered");
      return text(201, "", { location: "/" });
    } catch (error) {
      // Never the token or the body: only which service and why.
      log(`${platform} push failed: ${error instanceof Error ? error.message : String(error)}`);
      return text(502, "The push service didn't accept it");
    }
  };
}

/** What the phone is sent on iOS. Its notification extension swaps in the decrypted Reminder. */
export function apnsPayload(ciphertext) {
  return JSON.stringify({
    aps: {
      alert: { title: "Hearth reminder", body: "Open Hearth to see it." },
      sound: "default",
      "mutable-content": 1,
    },
    hearth: ciphertext,
  });
}

/**
 * Reads an APNs answer: 200 is sent, a dead token is gone, anything else throws.
 * Only "Unregistered" (410) counts as dead, because the Hearth server deletes
 * the device on it. "BadDeviceToken" and "DeviceTokenNotForTopic" are also what
 * a relay pointed at the wrong APNs host or topic gets for every working
 * phone, so they fail instead and the server keeps the device.
 */
export function apnsOutcome(status, responseBody) {
  if (status === 200) return "sent";
  let reason = "";
  try {
    reason = String(JSON.parse(responseBody || "{}").reason ?? "");
  } catch {
    // Not JSON: the status alone goes in the error.
  }
  if (status === 410 || reason === "Unregistered") return "gone";
  throw new Error(`APNs ${status}${reason ? ` ${reason}` : ""}`);
}

/** What the phone is sent on Android: data only, so the app's own service shows it. */
export function fcmMessage(token, ciphertext, ttl) {
  return JSON.stringify({ message: { token, data: { hearth: ciphertext }, android: { priority: "HIGH", ttl: `${ttl}s` } } });
}

/** Reads an FCM v1 answer the same way. A 404 alone isn't a dead token: a wrong project answers one too. */
export function fcmOutcome(status, responseBody) {
  if (status === 200) return "sent";
  let code = "";
  try {
    const error = JSON.parse(responseBody || "{}").error ?? {};
    code = String(error.details?.find((d) => d.errorCode)?.errorCode ?? error.status ?? "");
  } catch {
    // Not JSON: the status alone goes in the error.
  }
  if (code === "UNREGISTERED") return "gone";
  throw new Error(`FCM ${status}${code ? ` ${code}` : ""}`);
}
