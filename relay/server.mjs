// Runs the relay: `node relay/server.mjs`. See relay/README.md for the settings.
import { createServer } from "node:http";
import { clientIp, createRelay, rateLimiter, readBody } from "./relay.mjs";
import { apnsSender, fcmSender } from "./providers.mjs";

const env = process.env;

const send = {};
if (env.APNS_KEY) {
  if (!env.APNS_KEY_ID || !env.APNS_TEAM_ID || !env.APNS_TOPIC) throw new Error("APNS_KEY_ID, APNS_TEAM_ID and APNS_TOPIC are needed with APNS_KEY");
  send.ios = apnsSender({
    // An env file holds one line per setting, so the key's line breaks may be written as \n.
    keyPem: env.APNS_KEY.replaceAll("\\n", "\n"),
    keyId: env.APNS_KEY_ID,
    teamId: env.APNS_TEAM_ID,
    topic: env.APNS_TOPIC,
    host: env.APNS_HOST || undefined,
  });
}
if (env.FCM_SERVICE_ACCOUNT) send.android = fcmSender({ serviceAccount: JSON.parse(env.FCM_SERVICE_ACCOUNT) });
if (!send.ios && !send.android) throw new Error("Set APNS_KEY or FCM_SERVICE_ACCOUNT: with neither, the relay can't send anything");

const HOUR = 60 * 60 * 1000;
const handle = createRelay({
  send,
  allowToken: rateLimiter(Number(env.PUSHES_PER_DEVICE_PER_HOUR) || 60, HOUR),
  allowIp: rateLimiter(Number(env.PUSHES_PER_SERVER_PER_HOUR) || 600, HOUR),
  log: (line) => console.error(`[relay] ${line}`),
});

const server = createServer(async (request, response) => {
  try {
    const { status, headers, body } = await handle({
      method: request.method,
      path: new URL(request.url ?? "/", "http://relay").pathname,
      headers: request.headers,
      body: request.method === "POST" ? await readBody(request) : null,
      ip: clientIp(request.headers, request.socket.remoteAddress, env.TRUST_PROXY === "true"),
    });
    response.writeHead(status, headers).end(body);
  } catch {
    response.writeHead(500).end();
  }
});
server.requestTimeout = 15_000;
server.listen(Number(env.PORT) || 8080, () => console.log(`[relay] listening on ${Number(env.PORT) || 8080} for ${Object.keys(send).join(" and ")}`));

// `docker stop`: finish what is in flight, then go.
process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
  server.closeIdleConnections();
});
