// Runs the relay: `node relay/server.mjs`. See relay/README.md for the settings.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { MAX_BODY_BYTES, createRelay, rateLimiter } from "./relay.mjs";
import { apnsSender, fcmSender } from "./providers.mjs";

const env = process.env;
/** A setting given inline, or as the path of a file holding it (a mounted secret). */
const secret = (name) => env[name] || (env[`${name}_FILE`] ? readFileSync(env[`${name}_FILE`], "utf8") : "");

const send = {};
const apnsKey = secret("APNS_KEY");
if (apnsKey) {
  for (const name of ["APNS_KEY_ID", "APNS_TEAM_ID", "APNS_TOPIC"]) {
    if (!env[name]) throw new Error(`${name} is needed with APNS_KEY`);
  }
  send.ios = apnsSender({ keyPem: apnsKey, keyId: env.APNS_KEY_ID, teamId: env.APNS_TEAM_ID, topic: env.APNS_TOPIC, host: env.APNS_HOST || undefined });
}
const fcmAccount = secret("FCM_SERVICE_ACCOUNT");
if (fcmAccount) send.android = fcmSender({ serviceAccount: JSON.parse(fcmAccount) });
if (!send.ios && !send.android) throw new Error("Set APNS_KEY or FCM_SERVICE_ACCOUNT: with neither, the relay can't send anything");

const HOUR = 60 * 60 * 1000;
const handle = createRelay({
  send,
  allowToken: rateLimiter(Number(env.PUSHES_PER_DEVICE_PER_HOUR) || 60, HOUR),
  allowIp: rateLimiter(Number(env.PUSHES_PER_SERVER_PER_HOUR) || 600, HOUR),
  log: (line) => console.error(`[relay] ${line}`),
});

/** The caller's address: the proxy's word for it only when one is in front (TRUST_PROXY=true). */
function clientIp(request) {
  const forwarded = env.TRUST_PROXY === "true" ? String(request.headers["x-forwarded-for"] ?? "").split(",").pop()?.trim() : "";
  return forwarded || request.socket.remoteAddress || "unknown";
}

/**
 * The body. One over the limit isn't kept: what comes back is only long
 * enough to be refused as too large, and the rest is read and dropped so the
 * answer can still be sent (requestTimeout bounds how long that takes).
 */
function readBody(request) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    });
    request.on("end", () => resolve(size > MAX_BODY_BYTES ? Buffer.alloc(MAX_BODY_BYTES + 1) : Buffer.concat(chunks)));
    request.on("error", () => resolve(Buffer.alloc(0)));
  });
}

const server = createServer(async (request, response) => {
  try {
    const { status, headers, body } = await handle({
      method: request.method,
      path: new URL(request.url ?? "/", "http://relay").pathname,
      headers: request.headers,
      body: request.method === "POST" ? await readBody(request) : null,
      ip: clientIp(request),
    });
    response.writeHead(status, headers).end(body);
  } catch {
    response.writeHead(500).end();
  }
});
server.requestTimeout = 15_000;
server.listen(Number(env.PORT) || 8080, () => console.log(`[relay] listening on ${Number(env.PORT) || 8080} for ${Object.keys(send).join(" and ")}`));
