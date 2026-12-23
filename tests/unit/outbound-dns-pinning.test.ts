import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestUser, setupTestDb } from "../helpers/testDb";

// #709 follow-up — the guard resolved a name, checked the addresses, and then
// fetch() resolved it again, so a name that answered a permitted address to
// the check and a metadata address to the connection got through. The
// connection now goes to an address the guard checked at connect time.

const answers = vi.hoisted(() => ({ byName: new Map<string, string[]>(), unresolvable: new Set<string>() }));

vi.mock("node:dns/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:dns/promises")>();
  const lookup = vi.fn(async (hostname: string, options?: unknown) => {
    if (answers.unresolvable.has(hostname)) {
      throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: "ENOTFOUND" });
    }
    const queue = answers.byName.get(hostname);
    if (!queue) return actual.lookup(hostname, options as never);
    // Each lookup takes the next answer; the last one repeats.
    const address = queue.length > 1 ? queue.shift()! : queue[0];
    const entry = { address, family: address.includes(":") ? 6 : 4 };
    return (options as { all?: boolean } | undefined)?.all ? [entry] : entry;
  });
  return { ...actual, default: { ...actual, lookup }, lookup };
});

vi.mock("@/lib/auth", () => ({ auth: async () => ({ user: { role: "ADMIN" } }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/appSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/appSettings")>()),
  getOllamaConfig: vi.fn(),
}));

const db = setupTestDb();
const { assertSafeOutboundUrl, safeFetch, UnsafeOutboundUrlError } = await import("@/lib/net/outbound");
const { sendTestWebhook } = await import("@/lib/notifications/webhook");
const { aiProviderFetch } = await import("@/lib/ai/egressProxy");
const { callOllamaChat } = await import("@/lib/ai/chat/providers/ollama");
const { getOllamaConfig } = await import("@/lib/appSettings");
const { testOllamaConnection } = await import("@/lib/actions/app-settings");

let server: http.Server;
let port = 0;
let hits = 0;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    hits += 1;
    if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [{ name: "m" }] }));
    // Ollama's streamed chat: one line now, the rest a moment later.
    if (req.url === "/api/chat") {
      res.write('{"message":{"content":"Hel"}}\n');
      return setTimeout(() => res.end('{"message":{"content":"lo"}}\n'), 50);
    }
    // A streamed chat that never finishes.
    if (req.url === "/stall/api/chat") return res.write('{"message":{"content":"Hel"}}\n');
    res.end("reached");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  hits = 0;
  answers.byName.clear();
  answers.unresolvable.clear();
  vi.unstubAllEnvs();
  vi.stubEnv("AI_EGRESS_PROXY_URL", "");
});

// Not resolving isn't a policy failure: the check has no address to judge,
// and the connection itself then fails or is checked at connect time (#779).
it("lets a name that doesn't resolve through the check", async () => {
  answers.unresolvable.add("gone.test");
  await expect(assertSafeOutboundUrl("http://gone.test/hook")).resolves.toBeInstanceOf(URL);
});

describe("safeFetch connects to the address it checked (#709)", () => {
  it("refuses a name that answers a metadata address when it connects", async () => {
    answers.byName.set("rebind.test", ["127.0.0.1", "169.254.169.254"]);

    const error = await safeFetch(`http://rebind.test:${port}/hook`).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnsafeOutboundUrlError);
    expect((error as Error).message).toBe("rebind.test resolves to 169.254.169.254, a cloud instance-metadata address.");
    expect(hits).toBe(0);
  });

  it("refuses a name that turns local at connect time when local targets are blocked", async () => {
    vi.stubEnv("BLOCK_PRIVATE_NETWORK_TARGETS", "true");
    answers.byName.set("flip.test", ["93.184.216.34", "127.0.0.1"]);

    const error = await safeFetch(`http://flip.test:${port}/hook`).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnsafeOutboundUrlError);
    expect(hits).toBe(0);
  });

  it("logs a webhook refused at connect time as refused, not as a network error", async () => {
    answers.byName.set("hook.test", ["127.0.0.1", "169.254.169.254"]);
    const user = await createTestUser();
    const endpoint = await db.prisma.webhookEndpoint.create({
      data: { name: "Hook", url: `http://hook.test:${port}/hook`, secret: "s3cret", createdById: user.id },
    });

    expect(await sendTestWebhook(endpoint)).toBe(false);

    const log = await db.prisma.webhookLog.findFirstOrThrow({ where: { endpointId: endpoint.id } });
    expect([log.success, log.message]).toEqual([
      false,
      "Refused to deliver: hook.test resolves to 169.254.169.254, a cloud instance-metadata address.",
    ]);
    expect(hits).toBe(0);
  });

  it("connects to the checked address when the name answers the same both times", async () => {
    answers.byName.set("steady.test", ["127.0.0.1"]);

    const { response, body } = await safeFetch(`http://steady.test:${port}/hook`);

    expect([response.status, body, hits]).toEqual([200, "reached", 1]);
  });

  // #770 review: the cases above all use mocked answers. "localhost" goes
  // through the system resolver, which may answer ::1 as well as 127.0.0.1.
  it("connects to localhost through the real resolver", async () => {
    const { response, body } = await safeFetch(`http://localhost:${port}/hook`);

    expect([response.status, body, hits]).toEqual([200, "reached", 1]);
  });

  it("refuses localhost through the real resolver when local targets are blocked", async () => {
    vi.stubEnv("BLOCK_PRIVATE_NETWORK_TARGETS", "true");

    const error = await safeFetch(`http://localhost:${port}/hook`).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnsafeOutboundUrlError);
    expect(hits).toBe(0);
  });
});

// #769: AI provider calls checked the name, then the global fetch looked it
// up again. They now connect the way safeFetch does.
describe("aiProviderFetch connects to the address it checked (#769)", () => {
  const METADATA_REFUSAL = "ollama.test resolves to 169.254.169.254, a cloud instance-metadata address.";
  const useOllama = (baseUrl: string) => vi.mocked(getOllamaConfig).mockResolvedValue({ baseUrl, model: "m" });
  const chat = (onDelta?: (text: string) => void, signal?: AbortSignal) =>
    callOllamaChat(
      { apiKey: "", model: "m", system: "", messages: [{ role: "user", content: "Hi" }], tools: [], signal },
      onDelta,
    );

  it("refuses a name that answers a metadata address when it connects", async () => {
    answers.byName.set("ollama.test", ["127.0.0.1", "169.254.169.254"]);

    const error = await aiProviderFetch(`http://ollama.test:${port}/api/chat`, { method: "POST", body: "{}" }).catch(
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(UnsafeOutboundUrlError);
    expect((error as Error).message).toBe(METADATA_REFUSAL);
    expect(hits).toBe(0);
  });

  it("refuses a name that turns local at connect time when local targets are blocked", async () => {
    vi.stubEnv("BLOCK_PRIVATE_NETWORK_TARGETS", "true");
    answers.byName.set("ollama.test", ["93.184.216.34", "127.0.0.1"]);

    const error = await aiProviderFetch(`http://ollama.test:${port}/api/chat`).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnsafeOutboundUrlError);
    expect(hits).toBe(0);
  });

  it("refuses a local IP address when local targets are blocked", async () => {
    vi.stubEnv("BLOCK_PRIVATE_NETWORK_TARGETS", "true");

    const error = await aiProviderFetch(`http://127.0.0.1:${port}/api/chat`).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnsafeOutboundUrlError);
    expect(hits).toBe(0);
  });

  it("gives the refusal as the reason in the Ollama connection test, and the Assistant sends nothing", async () => {
    useOllama(`http://ollama.test:${port}`);

    answers.byName.set("ollama.test", ["127.0.0.1", "169.254.169.254"]);
    expect(await testOllamaConnection()).toEqual({ error: METADATA_REFUSAL });

    answers.byName.set("ollama.test", ["127.0.0.1", "169.254.169.254"]);
    expect(await chat()).toMatchObject({ ok: false, errorKind: "network" });
    expect(hits).toBe(0);
  });

  it.each(["ollama.test", "127.0.0.1", "localhost"])("still reaches a local Ollama at %s, streaming its reply", async (host) => {
    answers.byName.set("ollama.test", ["127.0.0.1"]);
    useOllama(`http://${host}:${port}`);
    const deltas: string[] = [];

    expect(await testOllamaConnection()).toEqual({ success: "Connected — 1 model available." });
    expect(await chat((text) => deltas.push(text))).toMatchObject({ ok: true, text: "Hello" });
    expect(deltas).toEqual(["Hel", "lo"]);
    expect(hits).toBe(2);
  });

  it("stops a streaming reply when the caller aborts", async () => {
    useOllama(`http://127.0.0.1:${port}/stall`);
    const stop = new AbortController();

    const result = await chat(() => stop.abort(), stop.signal);

    expect(result).toMatchObject({ ok: false });
    expect(hits).toBe(1);
  });
});
