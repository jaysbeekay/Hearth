import { generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  MAX_BODY_BYTES,
  apnsOutcome,
  apnsPayload,
  createRelay,
  fcmMessage,
  fcmOutcome,
  rateLimiter,
  ttlSeconds,
} from "../../relay/relay.mjs";
import { cached, fcmSender, jwt } from "../../relay/providers.mjs";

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
    expect(apnsOutcome(400, '{"reason":"BadDeviceToken"}')).toBe("gone");
    expect(apnsOutcome(400, '{"reason":"DeviceTokenNotForTopic"}')).toBe("gone");
    expect(() => apnsOutcome(403, '{"reason":"ExpiredProviderToken"}')).toThrow("APNs 403 ExpiredProviderToken");
    expect(() => apnsOutcome(500, "not json")).toThrow("APNs 500");
  });

  it("reads FCM answers", () => {
    expect(fcmOutcome(200, "{}")).toBe("sent");
    expect(fcmOutcome(404, '{"error":{"status":"NOT_FOUND"}}')).toBe("gone");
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
});
