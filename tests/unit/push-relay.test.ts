import { generateKeyPairSync, verify } from "node:crypto";
import { EventEmitter } from "node:events";
import http2 from "node:http2";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_BODY_BYTES,
  apnsOutcome,
  apnsPayload,
  clientIp,
  createRelay,
  fcmMessage,
  fcmOutcome,
  rateLimiter,
  readBody,
  senderKey,
  ttlSeconds,
} from "../../relay/relay.mjs";
import { apnsSender, cached, fcmSender, jwt } from "../../relay/providers.mjs";

// Checks a short time limit, so a slow one must fail: not the longer default.
vi.setConfig({ testTimeout: 5_000 });

// #1082 — the push relay: what it passes on, and everything it refuses.

const IOS_TOKEN = "a1".repeat(32);
const ANDROID_TOKEN = `${"f".repeat(22)}:APA91b${"X".repeat(120)}`;

type Outcome = "sent" | "gone";
type Push = { token: string; ciphertext: string; ttl: number };

function relay(overrides: Partial<Parameters<typeof createRelay>[0]> = {}) {
  const ios = vi.fn(async (push: Push): Promise<Outcome> => (push ? "sent" : "gone"));
  const android = vi.fn(async (push: Push): Promise<Outcome> => (push ? "sent" : "gone"));
  const log = vi.fn();
  const handle = createRelay({ send: { ios, android }, allowToken: () => true, allowIp: () => true, log, ...overrides });
  const post = (path: string, body: Buffer | null = Buffer.from("ciphertext"), headers: Record<string, string> = { "content-encoding": "aes128gcm" }) =>
    handle({ method: "POST", path, headers, body, ip: "203.0.113.9" });
  return { handle, post, ios, android, log };
}

describe("push relay requests", () => {
  it("passes an encrypted push on to APNs and answers as a push service does", async () => {
    const { post, ios, android } = relay();
    const body = Buffer.from([0, 255, 254, 1, 2, 3]);
    const response = await post(`/push/ios/${IOS_TOKEN}`, body, { "content-encoding": "aes128gcm", ttl: "3600" });
    expect(response.status).toBe(201);
    expect(ios).toHaveBeenCalledWith({ token: IOS_TOKEN, ciphertext: body.toString("base64url"), ttl: 3600 });
    expect(android).not.toHaveBeenCalled();
  });

  it("passes an Android push on to FCM", async () => {
    const { post, android } = relay();
    expect((await post(`/push/android/${ANDROID_TOKEN}`)).status).toBe(201);
    expect(android).toHaveBeenCalledWith({ token: ANDROID_TOKEN, ciphertext: Buffer.from("ciphertext").toString("base64url"), ttl: 86400 });
  });

  it("answers 410 for a token the push service says is gone, so the server drops the device", async () => {
    const { post } = relay({ send: { ios: async () => "gone" } });
    expect((await post(`/push/ios/${IOS_TOKEN}`)).status).toBe(410);
  });

  it("answers 502 when the push service fails, and logs neither the token nor the body", async () => {
    const { post, log } = relay({
      send: {
        ios: async () => {
          throw new Error("APNs 500 InternalServerError");
        },
      },
    });
    const response = await post(`/push/ios/${IOS_TOKEN}`, Buffer.from("secret-body"));
    expect(response.status).toBe(502);
    expect(response.body).not.toContain("APNs");
    expect(log).toHaveBeenCalledWith("ios push failed: APNs 500 InternalServerError");
    expect(JSON.stringify(log.mock.calls)).not.toContain(IOS_TOKEN);
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret-body");
  });

  it.each([
    ["an unknown path", "/", 404],
    ["an unknown platform", `/push/windows/${IOS_TOKEN}`, 404],
    ["an iOS token that isn't hex", `/push/ios/${"z".repeat(64)}`, 404],
    ["an iOS token that is too short", "/push/ios/abcd", 404],
    ["an Android token with a slash in it", `/push/android/${"a".repeat(70)}/extra`, 404],
    ["an Android token that is too long", `/push/android/${"a".repeat(513)}`, 404],
  ])("refuses %s", async (_name, path, status) => {
    const { post, ios, android } = relay();
    expect((await post(path)).status).toBe(status);
    expect(ios).not.toHaveBeenCalled();
    expect(android).not.toHaveBeenCalled();
  });

  it("refuses anything but POST on a device path", async () => {
    const { handle, ios } = relay();
    const response = await handle({ method: "GET", path: `/push/ios/${IOS_TOKEN}`, headers: {}, body: null, ip: "203.0.113.9" });
    expect(response.status).toBe(405);
    expect(response.headers.allow).toBe("POST");
    expect(ios).not.toHaveBeenCalled();
  });

  it("refuses a push that isn't aes128gcm, so nothing readable is ever relayed", async () => {
    const { post, ios } = relay();
    expect((await post(`/push/ios/${IOS_TOKEN}`, Buffer.from('{"title":"Car insurance"}'), { "content-type": "application/json" })).status).toBe(415);
    expect((await post(`/push/ios/${IOS_TOKEN}`, Buffer.from("x"), { "content-encoding": "aesgcm" })).status).toBe(415);
    expect(ios).not.toHaveBeenCalled();
  });

  it("refuses an empty push and one over the size limit", async () => {
    const { post, ios } = relay();
    expect((await post(`/push/ios/${IOS_TOKEN}`, Buffer.alloc(0))).status).toBe(400);
    expect((await post(`/push/ios/${IOS_TOKEN}`, null)).status).toBe(400);
    expect((await post(`/push/ios/${IOS_TOKEN}`, Buffer.alloc(MAX_BODY_BYTES + 1))).status).toBe(413);
    expect(ios).not.toHaveBeenCalled();
    expect((await post(`/push/ios/${IOS_TOKEN}`, Buffer.alloc(MAX_BODY_BYTES, 1))).status).toBe(201);
  });

  it("answers 429 once a device or a sender is over its limit", async () => {
    const perToken = relay({ allowToken: rateLimiter(2, 1000, () => 0) });
    expect((await perToken.post(`/push/ios/${IOS_TOKEN}`)).status).toBe(201);
    expect((await perToken.post(`/push/ios/${IOS_TOKEN}`)).status).toBe(201);
    const limited = await perToken.post(`/push/ios/${IOS_TOKEN}`);
    expect(limited.status).toBe(429);
    expect(limited.headers["retry-after"]).toBe("3600");
    // Another device is not held back by it.
    expect((await perToken.post(`/push/ios/${"b2".repeat(32)}`)).status).toBe(201);
    expect(perToken.ios).toHaveBeenCalledTimes(3);

    const perIp = relay({ allowIp: rateLimiter(1, 1000, () => 0) });
    expect((await perIp.post(`/push/ios/${IOS_TOKEN}`)).status).toBe(201);
    expect((await perIp.post(`/push/android/${ANDROID_TOKEN}`)).status).toBe(429);
    expect(perIp.android).not.toHaveBeenCalled();
  });

  it("answers 503 for a platform it has no keys for", async () => {
    const { post } = relay({ send: { ios: async () => "sent" } });
    expect((await post(`/push/android/${ANDROID_TOKEN}`)).status).toBe(503);
  });

  it("answers a health check", async () => {
    const { handle } = relay();
    expect((await handle({ method: "GET", path: "/health", headers: {}, body: null, ip: "x" })).status).toBe(200);
  });
});

describe("rateLimiter", () => {
  it("starts a new count once the window has passed", () => {
    let now = 0;
    const allow = rateLimiter(1, 1000, () => now);
    expect(allow("a")).toBe(true);
    expect(allow("a")).toBe(false);
    now = 999;
    expect(allow("a")).toBe(false);
    now = 1000;
    expect(allow("a")).toBe(true);
  });

  it("never holds more keys than its limit, and never shuts out a key it hasn't seen", () => {
    let now = 0;
    const allow = rateLimiter(1, 100_000, () => now, 2);
    expect(allow("a")).toBe(true);
    now = 1;
    expect(allow("b")).toBe(true);
    // Full: "c" is let in, in place of "a", whose window began first.
    expect(allow("c")).toBe(true);
    expect(allow("b")).toBe(false);
    expect(allow("c")).toBe(false);
    // "a" was forgotten, so it starts again, in place of "b".
    expect(allow("a")).toBe(true);
    expect(allow("c")).toBe(false);
  });
});

describe("who a sender is", () => {
  it("limits an iOS token once, however its hex is cased", async () => {
    const allowToken = vi.fn(() => true);
    const { post, ios } = relay({ allowToken });
    await post(`/push/ios/${IOS_TOKEN.toUpperCase()}`);
    expect(allowToken).toHaveBeenCalledWith(IOS_TOKEN);
    expect(ios.mock.calls[0][0].token).toBe(IOS_TOKEN);
  });

  it("limits an IPv6 sender by its /64, and an IPv4 one by its address", () => {
    expect(senderKey("203.0.113.9")).toBe("203.0.113.9");
    expect(senderKey("::ffff:203.0.113.9")).toBe("::ffff:203.0.113.9");
    expect(senderKey("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:1:2");
    expect(senderKey("2001:db8:1:2::1")).toBe("2001:db8:1:2");
    expect(senderKey("2001:db8::1")).toBe("2001:db8:0:0");
    expect(senderKey("::1")).toBe("0:0:0:0");
  });

  it("counts every address in one /64 against the same limit", async () => {
    const allowIp = vi.fn(() => true);
    const { handle } = relay({ allowIp });
    for (const ip of ["2001:db8:1:2::1", "2001:db8:1:2::2"]) {
      await handle({ method: "POST", path: `/push/ios/${IOS_TOKEN}`, headers: { "content-encoding": "aes128gcm" }, body: Buffer.from("x"), ip });
    }
    expect(allowIp.mock.calls).toEqual([["2001:db8:1:2"], ["2001:db8:1:2"]]);
  });

  it("takes a proxy's word for the address only when told one is in front, and never the caller's own claim", () => {
    const headers = { "x-forwarded-for": "198.51.100.1, 203.0.113.9" };
    expect(clientIp(headers, "10.0.0.2", false)).toBe("10.0.0.2");
    expect(clientIp(headers, "10.0.0.2", true)).toBe("203.0.113.9");
    expect(clientIp({}, "10.0.0.2", true)).toBe("10.0.0.2");
    expect(clientIp({}, undefined, false)).toBe("unknown");
    // A proxy that adds the port: the same sender whatever port it came from.
    expect(clientIp({ "x-forwarded-for": "203.0.113.9:51234" }, "10.0.0.2", true)).toBe("203.0.113.9");
    expect(clientIp({ "x-forwarded-for": "[2001:db8::1]:443" }, "10.0.0.2", true)).toBe("2001:db8::1");
    expect(clientIp({ "x-forwarded-for": "2001:db8::1" }, "10.0.0.2", true)).toBe("2001:db8::1");
  });
});

describe("readBody", () => {
  it("keeps a body within the limit, and only the size of one over it", async () => {
    expect(await readBody(Readable.from([Buffer.from("ab"), Buffer.from("cd")]), 4)).toEqual(Buffer.from("abcd"));
    const over = await readBody(Readable.from([Buffer.alloc(3, 1), Buffer.alloc(3, 1)]), 4);
    expect(over).toHaveLength(5);
    expect(over.every((byte) => byte === 0)).toBe(true);
  });

  it("is empty when the request breaks off", async () => {
    const request = new Readable({ read() {} });
    const body = readBody(request, 4);
    request.destroy(new Error("reset"));
    expect(await body).toHaveLength(0);
  });
});

describe("ttlSeconds", () => {
  it("takes whole seconds, caps them at four weeks, and falls back to a day", () => {
    expect(ttlSeconds("60")).toBe(60);
    expect(ttlSeconds("0")).toBe(0);
    expect(ttlSeconds("999999999")).toBe(28 * 86400);
    for (const bad of [undefined, "", "-1", "1.5", "abc", "1e9"]) expect(ttlSeconds(bad)).toBe(86400);
  });
});

describe("what the push services are sent", () => {
  it("fits APNs's 4096 bytes at the largest push the relay takes", () => {
    const payload = apnsPayload(Buffer.alloc(MAX_BODY_BYTES, 255).toString("base64url"));
    expect(Buffer.byteLength(payload)).toBeLessThanOrEqual(4096);
    const parsed = JSON.parse(payload);
    // mutable-content lets the app's extension put the decrypted Reminder in.
    expect(parsed.aps["mutable-content"]).toBe(1);
    expect(parsed.aps.alert.title).toBe("Hearth reminder");
  });

  it("sends Android a data-only message", () => {
    const { message } = JSON.parse(fcmMessage("tok", "abc", 120));
    expect(message).toEqual({ token: "tok", data: { hearth: "abc" }, android: { priority: "HIGH", ttl: "120s" } });
    expect(message.notification).toBeUndefined();
  });

  it("reads APNs answers", () => {
    expect(apnsOutcome(200, "")).toBe("sent");
    expect(apnsOutcome(410, '{"reason":"Unregistered"}')).toBe("gone");
    // What a relay on the wrong APNs host or topic gets for a working phone:
    // a failure, so the server keeps the device.
    expect(() => apnsOutcome(400, '{"reason":"BadDeviceToken"}')).toThrow("APNs 400 BadDeviceToken");
    expect(() => apnsOutcome(400, '{"reason":"DeviceTokenNotForTopic"}')).toThrow("APNs 400 DeviceTokenNotForTopic");
    expect(() => apnsOutcome(403, '{"reason":"ExpiredProviderToken"}')).toThrow("APNs 403 ExpiredProviderToken");
    expect(() => apnsOutcome(500, "not json")).toThrow("APNs 500");
  });

  it("reads FCM answers", () => {
    expect(fcmOutcome(200, "{}")).toBe("sent");
    expect(fcmOutcome(404, '{"error":{"status":"NOT_FOUND","details":[{"errorCode":"UNREGISTERED"}]}}')).toBe("gone");
    // A wrong project answers 404 too: a failure, so the server keeps the device.
    expect(() => fcmOutcome(404, '{"error":{"status":"NOT_FOUND"}}')).toThrow("FCM 404 NOT_FOUND");
    expect(fcmOutcome(400, '{"error":{"status":"INVALID_ARGUMENT","details":[{"errorCode":"UNREGISTERED"}]}}')).toBe("gone");
    expect(() => fcmOutcome(400, '{"error":{"status":"INVALID_ARGUMENT"}}')).toThrow("FCM 400 INVALID_ARGUMENT");
    expect(() => fcmOutcome(401, "<html>")).toThrow("FCM 401");
  });
});

describe("signing in to the push services", () => {
  it("signs an ES256 token APNs can verify", () => {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const token = jwt({ alg: "ES256", kid: "KEY1" }, { iss: "TEAM1", iat: 1 }, privateKey);
    const [header, claims, signature] = token.split(".");
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({ alg: "ES256", kid: "KEY1" });
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toEqual({ iss: "TEAM1", iat: 1 });
    const raw = Buffer.from(signature, "base64url");
    expect(raw).toHaveLength(64);
    expect(verify("sha256", Buffer.from(`${header}.${claims}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, raw)).toBe(true);
  });

  it("makes a value again only once it is too old", async () => {
    let now = 0;
    const make = vi.fn(async () => `v${make.mock.calls.length}`);
    const get = cached(make, 100, () => now);
    expect(await get()).toBe("v1");
    now = 100;
    expect(await get()).toBe("v1");
    now = 101;
    expect(await get()).toBe("v2");
  });

  it("shares one call between callers that arrive together, and doesn't keep a failure", async () => {
    const make = vi.fn(async () => "v");
    const get = cached(make, 100, () => 0);
    expect(await Promise.all([get(), get()])).toEqual(["v", "v"]);
    expect(make).toHaveBeenCalledTimes(1);
    get.forget();
    await get();
    expect(make).toHaveBeenCalledTimes(2);

    const failing = vi.fn(async () => {
      if (failing.mock.calls.length === 1) throw new Error("down");
      return "up";
    });
    const retry = cached(failing, 100, () => 0);
    await expect(retry()).rejects.toThrow("down");
    expect(await retry()).toBe("up");
  });

  it("gets one Google access token for many FCM pushes, and reports a dead token as gone", async () => {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const calls: { url: string; init: RequestInit }[] = [];
    const answers = [
      new Response(JSON.stringify({ access_token: "ya29.test" })),
      new Response("{}"),
      new Response(JSON.stringify({ error: { status: "NOT_FOUND", details: [{ errorCode: "UNREGISTERED" }] } }), { status: 404 }),
    ];
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return answers.shift()!;
    }) as unknown as typeof globalThis.fetch;
    const send = fcmSender({
      serviceAccount: { client_email: "relay@hearth.iam.gserviceaccount.com", project_id: "hearth-push", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() },
      fetch,
    });
    expect(await send({ token: "tok", ciphertext: "abc", ttl: 60 })).toBe("sent");
    expect(await send({ token: "tok", ciphertext: "abc", ttl: 60 })).toBe("gone");

    expect(calls.map((call) => call.url)).toEqual([
      "https://oauth2.googleapis.com/token",
      "https://fcm.googleapis.com/v1/projects/hearth-push/messages:send",
      "https://fcm.googleapis.com/v1/projects/hearth-push/messages:send",
    ]);
    const assertion = (calls[0].init.body as URLSearchParams).get("assertion")!;
    const [header, claims, signature] = assertion.split(".");
    expect(JSON.parse(Buffer.from(claims, "base64url").toString())).toMatchObject({
      iss: "relay@hearth.iam.gserviceaccount.com",
      scope: "https://www.googleapis.com/auth/firebase.messaging",
      aud: "https://oauth2.googleapis.com/token",
    });
    expect(verify("sha256", Buffer.from(`${header}.${claims}`), publicKey, Buffer.from(signature, "base64url"))).toBe(true);
    expect((calls[1].init.headers as Record<string, string>).authorization).toBe("Bearer ya29.test");
    expect(JSON.parse(calls[1].init.body as string).message.data).toEqual({ hearth: "abc" });
  });

  it("fails the push when Google refuses the service account", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const fetch = (async () => new Response("no", { status: 401 })) as unknown as typeof globalThis.fetch;
    const send = fcmSender({
      serviceAccount: { client_email: "a@b", project_id: "p", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() },
      fetch,
    });
    await expect(send({ token: "tok", ciphertext: "abc", ttl: 60 })).rejects.toThrow("Google sign-in 401");
  });

  it("fails the push when Google's answer has no access token, and signs in again after a refused one", async () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const serviceAccount = { client_email: "a@b", project_id: "p", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
    const none = (async () => new Response("{}")) as unknown as typeof globalThis.fetch;
    await expect(fcmSender({ serviceAccount, fetch: none })({ token: "tok", ciphertext: "abc", ttl: 60 })).rejects.toThrow("no access token");

    const urls: string[] = [];
    const answers = [new Response(JSON.stringify({ access_token: "old" })), new Response("{}", { status: 401 }), new Response(JSON.stringify({ access_token: "new" })), new Response("{}")];
    const fetch = (async (url: string) => {
      urls.push(url);
      return answers.shift()!;
    }) as unknown as typeof globalThis.fetch;
    const send = fcmSender({ serviceAccount, fetch });
    await expect(send({ token: "tok", ciphertext: "abc", ttl: 60 })).rejects.toThrow("FCM 401");
    expect(await send({ token: "tok", ciphertext: "abc", ttl: 60 })).toBe("sent");
    expect(urls.filter((url) => url.includes("oauth2"))).toHaveLength(2);
  });
});

describe("apnsSender", () => {
  // A stand-in for the HTTP/2 connection to APNs.
  function apns(answer: { status?: number; body?: string }) {
    const sessions: (EventEmitter & { closed: boolean; destroyed: boolean; close: () => void; idle?: () => void; request: ReturnType<typeof vi.fn> })[] = [];
    const sent: { headers: Record<string, string>; payload: string }[] = [];
    const timeouts: (() => void)[] = [];
    const connectTo = vi.fn(() => {
      const session = Object.assign(new EventEmitter(), {
        closed: false,
        destroyed: false,
        close: () => void (session.closed = true),
        destroy: () => void (session.destroyed = true),
        idle: undefined as (() => void) | undefined,
        setTimeout: (_ms: number, onIdle: () => void) => void (session.idle = onIdle),
        request: vi.fn((headers: Record<string, string>) => {
          const request = Object.assign(new EventEmitter(), {
            setEncoding: () => {},
            setTimeout: (_ms: number, onTimeout: () => void) => void timeouts.push(onTimeout),
            close: () => void request.emit("close"),
            end: (payload: string) => {
              sent.push({ headers, payload });
              if (answer.status === undefined) return;
              queueMicrotask(() => {
                request.emit("response", { ":status": answer.status });
                request.emit("data", answer.body ?? "");
                request.emit("close");
              });
            },
          });
          return request;
        }),
      });
      sessions.push(session);
      queueMicrotask(() => session.emit("connect"));
      return session;
    });
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const send = apnsSender({
      keyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      keyId: "KEY1",
      teamId: "TEAM1",
      topic: "com.example.app",
      connectTo: connectTo as never,
    });
    return { send, sent, sessions, timeouts, connectTo };
  }

  it("sends the ciphertext to the device's path on one connection, with when to give up", async () => {
    const { send, sent, connectTo } = apns({ status: 200 });
    expect(await send({ token: IOS_TOKEN, ciphertext: "abc", ttl: 60 })).toBe("sent");
    expect(await send({ token: IOS_TOKEN, ciphertext: "abc", ttl: 0 })).toBe("sent");
    expect(connectTo).toHaveBeenCalledTimes(1);
    expect(connectTo).toHaveBeenCalledWith("https://api.push.apple.com");
    expect(sent[0].headers).toMatchObject({ ":method": "POST", ":path": `/3/device/${IOS_TOKEN}`, "apns-topic": "com.example.app", "apns-push-type": "alert" });
    expect(Number(sent[0].headers["apns-expiration"])).toBeGreaterThan(Date.now() / 1000);
    expect(sent[1].headers["apns-expiration"]).toBe("0");
    expect(sent[1].headers.authorization).toBe(sent[0].headers.authorization);
    expect(JSON.parse(sent[0].payload).hearth).toBe("abc");
  });

  it("fails a push APNs doesn't answer, and opens a new connection for the next", async () => {
    const { send, sessions, timeouts, connectTo } = apns({});
    const push = send({ token: IOS_TOKEN, ciphertext: "abc", ttl: 60 });
    await vi.waitFor(() => expect(timeouts).toHaveLength(1));
    timeouts[0]();
    await expect(push).rejects.toThrow("APNs didn't answer");
    // Closed, not destroyed: other pushes on it are left to finish.
    expect(sessions[0].closed).toBe(true);
    expect(sessions[0].destroyed).toBe(false);
    void send({ token: IOS_TOKEN, ciphertext: "abc", ttl: 60 }).catch(() => {});
    await vi.waitFor(() => expect(connectTo).toHaveBeenCalledTimes(2));
  });

  it("fails a push when APNs never finishes connecting, and opens a new connection for the next", async () => {
    // Accepts the TCP connection and then says nothing, so TLS never completes.
    const sockets: Socket[] = [];
    const silent = createServer((socket) => void sockets.push(socket));
    await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
    const { port } = silent.address() as AddressInfo;
    const connectTo = vi.fn(() => http2.connect(`https://127.0.0.1:${port}`));
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const send = apnsSender({
      keyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      keyId: "KEY1",
      teamId: "TEAM1",
      topic: "com.example.app",
      timeoutMs: 150,
      connectTo: connectTo as never,
    });
    try {
      await expect(send({ token: IOS_TOKEN, ciphertext: "abc", ttl: 60 })).rejects.toThrow("APNs didn't connect");
      await expect(send({ token: IOS_TOKEN, ciphertext: "abc", ttl: 60 })).rejects.toThrow("APNs didn't connect");
      expect(connectTo).toHaveBeenCalledTimes(2);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => silent.close(resolve));
    }
  }, 3000);

  it("closes a connection left idle, so the next push isn't lost on a dead one", async () => {
    const { send, sessions, connectTo } = apns({ status: 200 });
    await send({ token: IOS_TOKEN, ciphertext: "abc", ttl: 60 });
    sessions[0].idle?.();
    expect(sessions[0].closed).toBe(true);
    expect(await send({ token: IOS_TOKEN, ciphertext: "abc", ttl: 60 })).toBe("sent");
    expect(connectTo).toHaveBeenCalledTimes(2);
  });

  it("signs a new provider token after APNs refuses one", async () => {
    const { send, sent } = apns({ status: 403, body: '{"reason":"ExpiredProviderToken"}' });
    await expect(send({ token: IOS_TOKEN, ciphertext: "abc", ttl: 60 })).rejects.toThrow("APNs 403 ExpiredProviderToken");
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await expect(send({ token: IOS_TOKEN, ciphertext: "abc", ttl: 60 })).rejects.toThrow("APNs 403");
    expect(sent[1].headers.authorization).not.toBe(sent[0].headers.authorization);
  });
});
