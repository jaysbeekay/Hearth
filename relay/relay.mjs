// #1082: the push relay. A self-hosted Hearth server can't push to the store
// app: Apple and Google take pushes only from whoever holds the app's keys.
// So the phone registers with its server as a Web Push device whose endpoint
// is this relay, and the relay passes what it is sent on to APNs or FCM.
//
// It only ever sees a device token and ciphertext. The server encrypts each
// Reminder to keys that never leave the phone (RFC 8291, aes128gcm), so the
// relay can't read one, and nothing here says which household or server sent
// it. Nothing is stored.

/** APNs allows 4096 bytes for the whole payload; base64 adds a third. */
export const MAX_BODY_BYTES = 2800;
/** Web Push's own default when the sender names none. */
const DEFAULT_TTL_S = 24 * 60 * 60;
const MAX_TTL_S = 28 * 24 * 60 * 60;

const TOKEN = {
  // APNs device tokens are hex; 32 bytes today, and Apple says not to assume it.
  ios: /^[0-9a-f]{64,200}$/i,
  // FCM registration tokens.
  android: /^[A-Za-z0-9_:-]{64,512}$/,
};

/** At most `limit` hits per key in each window. Old keys are dropped as it goes. */
export function rateLimiter(limit, windowMs, now = Date.now) {
  const hits = new Map();
  return (key) => {
    const at = now();
    if (hits.size > 50_000) {
      for (const [k, v] of hits) if (at - v.start >= windowMs) hits.delete(k);
    }
    const entry = hits.get(key);
    if (!entry || at - entry.start >= windowMs) {
      hits.set(key, { start: at, count: 1 });
      return true;
    }
    entry.count += 1;
    return entry.count <= limit;
  };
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
    const [, platform, token] = match;
    if (!TOKEN[platform].test(token)) return text(404, "Unknown device");
    // Checked before anything is read or sent, so a flood costs little.
    if (!allowIp(ip) || !allowToken(token)) return text(429, "Too many pushes", { "retry-after": "3600" });
    if (String(headers["content-encoding"] ?? "").toLowerCase() !== "aes128gcm") {
      return text(415, "Only aes128gcm encrypted pushes are relayed");
    }
    if (!body || body.length === 0) return text(400, "Empty push");
    if (body.length > MAX_BODY_BYTES) return text(413, "Push too large");
    const sender = send[platform];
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

/** APNs reasons that mean the token will never work again. */
const APNS_GONE = new Set(["BadDeviceToken", "Unregistered", "DeviceTokenNotForTopic"]);

/** Reads an APNs answer: 200 is sent, a dead token is gone, anything else throws. */
export function apnsOutcome(status, responseBody) {
  if (status === 200) return "sent";
  let reason = "";
  try {
    reason = String(JSON.parse(responseBody || "{}").reason ?? "");
  } catch {
    // Not JSON: the status alone goes in the error.
  }
  if (status === 410 || APNS_GONE.has(reason)) return "gone";
  throw new Error(`APNs ${status}${reason ? ` ${reason}` : ""}`);
}

/** What the phone is sent on Android: data only, so the app's own service shows it. */
export function fcmMessage(token, ciphertext, ttl) {
  return JSON.stringify({ message: { token, data: { hearth: ciphertext }, android: { priority: "HIGH", ttl: `${ttl}s` } } });
}

/** Reads an FCM v1 answer the same way. */
export function fcmOutcome(status, responseBody) {
  if (status === 200) return "sent";
  let code = "";
  try {
    const error = JSON.parse(responseBody || "{}").error ?? {};
    code = String(error.details?.find((d) => d.errorCode)?.errorCode ?? error.status ?? "");
  } catch {
    // Not JSON: the status alone goes in the error.
  }
  if (status === 404 || code === "UNREGISTERED") return "gone";
  throw new Error(`FCM ${status}${code ? ` ${code}` : ""}`);
}
