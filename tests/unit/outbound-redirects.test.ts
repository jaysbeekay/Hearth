import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import { classifyAddress, safeFetch } from "@/lib/net/outbound";
import { sendTestWebhook } from "@/lib/notifications/webhook";
import { sendTestNtfy } from "@/lib/notifications/ntfy";
import { aiProviderFetch } from "@/lib/ai/egressProxy";
import { getNtfyConfig, getOllamaConfig, isNtfyConfigured } from "@/lib/appSettings";
import { callOllamaChat } from "@/lib/ai/chat/providers/ollama";

// Checks a short time limit, so a slow one must fail: not the longer default.
vi.setConfig({ testTimeout: 5_000 });

// #709 — the outbound guard checks the configured URL, so a redirect from it
// to an address the guard would refuse mustn't be followed.

vi.mock("@/lib/appSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/appSettings")>()),
  getNtfyConfig: vi.fn(),
  getOllamaConfig: vi.fn(),
  isNtfyConfigured: vi.fn(),
}));

const db = setupTestDb();

let target: http.Server;
let redirector: http.Server;
let targetHits = 0;
let redirectorUrl = "";
let okUrl = "";

const listen = (server: http.Server) =>
  new Promise<string>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)),
  );

beforeAll(async () => {
  target = http.createServer((_req, res) => {
    targetHits += 1;
    res.end("reached");
  });
  const targetUrl = await listen(target);
  redirector = http.createServer((req, res) => {
    if (req.url?.startsWith("/ok")) return res.end("fine");
    if (req.url?.startsWith("/big")) return res.end("x".repeat(200 * 1024));
    // Accepts, then never finishes the reply.
    if (req.url?.startsWith("/stall")) return res.writeHead(200).write("partial");
    // Accepts, then drops the connection mid-reply.
    if (req.url?.startsWith("/drop")) {
      res.writeHead(200, { "content-length": "1000" }).write("partial");
      return setTimeout(() => res.destroy(), 20);
    }
    res.writeHead(307, { location: `${targetUrl}/stolen` }).end();
  });
  const base = await listen(redirector);
  redirectorUrl = `${base}/hook`;
  okUrl = `${base}/ok`;
});

afterAll(() => {
  target.close();
  redirector.closeAllConnections();
  redirector.close();
});

beforeEach(() => {
  targetHits = 0;
});

describe("outbound requests don't follow redirects", () => {
  it("safeFetch returns the 3xx instead of following it", async () => {
    const { response } = await safeFetch(redirectorUrl, { method: "POST", body: "x" });
    expect(response.status).toBe(307);
    expect(targetHits).toBe(0);
  });

  it("logs a redirected webhook as failed, without following it", async () => {
    const endpoint = await db.prisma.webhookEndpoint.create({
      data: { name: "Hook", url: redirectorUrl, secret: "s3cret", createdById: (await createTestUser()).id },
    });
    expect(await sendTestWebhook(endpoint)).toBe(false);
    expect(targetHits).toBe(0);
    const log = await db.prisma.webhookLog.findFirstOrThrow({ where: { endpointId: endpoint.id } });
    expect(log).toMatchObject({ success: false, statusCode: 307, message: "HTTP 307: redirects aren't followed" });
  });

  it("still delivers a webhook that answers 200", async () => {
    const endpoint = await db.prisma.webhookEndpoint.create({
      data: { name: "Ok", url: okUrl, createdById: (await createTestUser()).id },
    });
    expect(await sendTestWebhook(endpoint)).toBe(true);
  });

  it("reports a redirected ntfy server as a failure, without following it", async () => {
    vi.mocked(isNtfyConfigured).mockResolvedValue(true);
    vi.mocked(getNtfyConfig).mockResolvedValue({ url: redirectorUrl.replace(/\/hook$/, ""), topic: "hook", token: "tok" });
    await expect(sendTestNtfy()).rejects.toThrow("HTTP 307: redirects aren't followed");
    expect(targetHits).toBe(0);
  });

  it("ignores a caller's redirect: follow (#709 review)", async () => {
    const { response } = await safeFetch(redirectorUrl, { redirect: "follow" });
    expect(response.status).toBe(307);
    const ai = await aiProviderFetch(redirectorUrl, { redirect: "follow" });
    expect(ai.status).toBe(307);
    expect(targetHits).toBe(0);
  });

  // A reply over the cap is cut off, not a failure: the webhook was delivered,
  // and logging it as refused made the scheduler send it again (#709 review).
  it("cuts off an oversized reply and still counts the 200 as delivered", async () => {
    const bigUrl = okUrl.replace(/\/ok$/, "/big");
    const { response, body } = await safeFetch(bigUrl, {}, { maxBytes: 1024 });
    expect(response.status).toBe(200);
    expect(body).toHaveLength(1024);
    const endpoint = await db.prisma.webhookEndpoint.create({
      data: { name: "Big", url: bigUrl, createdById: (await createTestUser()).id },
    });
    expect(await sendTestWebhook(endpoint)).toBe(true);
    const log = await db.prisma.webhookLog.findFirstOrThrow({ where: { endpointId: endpoint.id } });
    expect(log).toMatchObject({ success: true, statusCode: 200, message: null });
  });

  // #725 review: the status decides delivery, so a reply body that stalls or
  // breaks off after a 200 mustn't turn a delivered webhook into a failure
  // (and a resend).
  it("keeps the 200 when the reply body stalls until the timeout", async () => {
    const stallUrl = okUrl.replace(/\/ok$/, "/stall");
    const { response, body } = await safeFetch(stallUrl, {}, { timeoutMs: 300 });
    expect(response.status).toBe(200);
    expect(body).toBe("partial");
  });

  it("logs a webhook as delivered when the connection drops after a 200", async () => {
    const dropUrl = okUrl.replace(/\/ok$/, "/drop");
    const endpoint = await db.prisma.webhookEndpoint.create({
      data: { name: "Drop", url: dropUrl, createdById: (await createTestUser()).id },
    });
    expect(await sendTestWebhook(endpoint)).toBe(true);
    const log = await db.prisma.webhookLog.findFirstOrThrow({ where: { endpointId: endpoint.id } });
    expect(log).toMatchObject({ success: true, statusCode: 200, message: null });
  });

  it("doesn't follow a redirect from an AI provider or Ollama URL", async () => {
    const response = await aiProviderFetch(redirectorUrl, { method: "POST", body: "{}" });
    expect(response.status).toBe(307);
    expect(targetHits).toBe(0);
  });

  // #709 review: a moved Ollama URL should be recognisable from the chat error.
  it("says the redirect wasn't followed when the assistant's Ollama URL redirects", async () => {
    vi.mocked(getOllamaConfig).mockResolvedValue({ baseUrl: redirectorUrl, model: "m" });
    const result = await callOllamaChat({ apiKey: "", model: "m", system: "", messages: [], tools: [] });
    expect(result).toMatchObject({ ok: false, message: "HTTP 307: redirects aren't followed" });
    expect(targetHits).toBe(0);
  });
});

describe("IPv6 forms that carry an IPv4 address (#709)", () => {
  it.each([
    ["::ffff:a9fe:a9fe", "metadata"],
    ["::ffff:169.254.169.254", "metadata"],
    ["::ffff:0:a9fe:a9fe", "metadata"], // SIIT
    ["64:ff9b::a9fe:a9fe", "metadata"], // NAT64
    ["64:ff9b::169.254.169.254", "metadata"],
    ["2002:a9fe:a9fe::1", "metadata"], // 6to4
    ["::a9fe:a9fe", "metadata"], // IPv4-compatible
    ["::7f00:1", "local"],
    ["64:ff9b::a00:1", "local"], // 10.0.0.1
    ["2002:c0a8:101::", "local"], // 192.168.1.1
    ["::ffff:8.8.8.8", "public"],
    ["2002:808:808::1", "public"],
    ["::1", "local"],
    ["::", "local"],
    ["2001:db8::1", "public"],
    ["fd00:ec2::254", "metadata"],
    ["64:ff9b:1::a9fe:a9fe", "metadata"], // local-use NAT64
    ["64:ff9b:1::808:808", "local"],
    ["64:ff9b:1:2:3::1", "local"],
  ])("classifies %s as %s", (address, expected) => {
    expect(classifyAddress(address)).toBe(expected);
  });
});
