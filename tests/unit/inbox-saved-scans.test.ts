// #798 — a document waiting in the Inbox goes to the AI once per type, not
// each time the Inbox is opened. Real rows and files behind the real route;
// only the session, text extraction and the AI provider are stubbed.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ByokUser } from "@/lib/ai/types";
import { createTestUser, setupTestDb } from "../helpers/testDb";

const callCloud = vi.hoisted(() => vi.fn());
const providerFetch = vi.hoisted(() => vi.fn());
const setup = vi.hoisted(() => ({ byok: {} as unknown, ollama: { baseUrl: "", model: "" }, text: "" }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/ai/providers/anthropic", () => ({ callAnthropic: callCloud }));
vi.mock("@/lib/ai/egressProxy", () => ({ aiProviderFetch: providerFetch }));
vi.mock("@/lib/ai/extract", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/extract")>()),
  getByokConfig: async () => setup.byok,
}));
vi.mock("@/lib/crypto", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/crypto")>()),
  decryptSecret: (value: string) => value,
}));
vi.mock("@/lib/appSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/appSettings")>()),
  getOllamaConfig: async () => setup.ollama,
  isOllamaConfigured: async () => Boolean(setup.ollama.baseUrl),
}));
vi.mock("@/lib/documents/textExtraction", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/documents/textExtraction")>()),
  extractSearchableText: async () => setup.text,
}));

import { POST } from "@/app/api/documents/inbox/[id]/extract/route";
import { classifyInboxDocument } from "@/lib/actions/import";
import { auth } from "@/lib/auth";
import { addInboxDocumentCommand, recordInboxExtractedTextCommand } from "@/lib/commands/inboxDocuments";
import { RATE_LIMITS } from "@/lib/rateLimit";

const db = setupTestDb();
const CLOUD: ByokUser = { aiProvider: "ANTHROPIC", aiApiKeyEncrypted: "test-key", aiModel: null };
const NO_PROVIDER: ByokUser = { aiProvider: null, aiApiKeyEncrypted: null, aiModel: null };
const RECEIPT = "Harbour Appliances Pty Ltd\nInvoice date: 14/11/2026\nProduct: Dryer\nTotal: $1,299.00";

let userId = "";
async function signIn(role = "MEMBER") {
  userId = (await createTestUser()).id;
  vi.mocked(auth).mockResolvedValue({ user: { id: userId, role } } as never);
}

beforeEach(async () => {
  callCloud.mockReset().mockResolvedValue(JSON.stringify({ title: "Power plan", description: "Heat pump dryer" }));
  providerFetch.mockReset();
  setup.byok = CLOUD;
  setup.ollama = { baseUrl: "", model: "" };
  setup.text = RECEIPT;
  // A new member each time, so the scan limits start from nothing.
  await signIn();
});

const addDocument = async (name = "receipt.pdf") =>
  (await addInboxDocumentCommand({ file: new File(["%PDF-1.4\n% scan\n"], name, { type: "application/pdf" }), uploadedById: null })).id;

function request(id: string, body: object = { target: "PRODUCT" }) {
  const req = new NextRequest(`http://localhost/api/documents/inbox/${id}/extract`, { method: "POST", body: JSON.stringify(body) });
  return POST(req, { params: Promise.resolve({ id }) });
}
const scan = async (id: string, body?: object) => (await request(id, body)).json();
const savedScans = async (id: string) =>
  (await db.prisma.inboxDocument.findUniqueOrThrow({ where: { id } })).scanResults;

describe("opening the Inbox again (#798)", () => {
  it("makes one provider call per document, and gives the same answer", async () => {
    const ids = [await addDocument("a.pdf"), await addDocument("b.pdf"), await addDocument("c.pdf")];
    const first = await Promise.all(ids.map((id) => scan(id)));
    expect(callCloud).toHaveBeenCalledTimes(3);
    expect(await Promise.all(ids.map((id) => scan(id)))).toEqual(first);
    expect(callCloud).toHaveBeenCalledTimes(3);
    expect(first[0]).toMatchObject({ source: "byok", fields: { description: "Dryer", price: "1299.00" } });
  });

  it("keeps an answer for each type", async () => {
    const id = await addDocument();
    for (const target of ["PRODUCT", "CONTRACT", "PRODUCT", "CONTRACT"]) await scan(id, { target });
    expect(callCloud).toHaveBeenCalledTimes(2);
    expect((await scan(id, { target: "CONTRACT" })).fields.title).toBe("Power plan");
  });

  it("asks a local Ollama once too", async () => {
    setup.byok = NO_PROVIDER;
    setup.ollama = { baseUrl: "http://ollama.test", model: "m" };
    providerFetch.mockImplementation(async () => Response.json({ response: '{"warrantyEndDate":"2028-11-14"}' }));
    const id = await addDocument();
    for (let i = 0; i < 2; i++) expect(await scan(id)).toMatchObject({ source: "llm", fields: { warrantyEndDate: "2028-11-14" } });
    expect(providerFetch).toHaveBeenCalledOnce();
  });

  it("doesn't use up the scan limits", async () => {
    const id = await addDocument();
    for (let i = 0; i <= RATE_LIMITS.documentExtraction.limit; i++) expect((await request(id)).status).toBe(200);
    expect(callCloud).toHaveBeenCalledOnce();
  });

  it("still limits real scans", async () => {
    const id = await addDocument();
    for (let i = 0; i < RATE_LIMITS.documentExtraction.limit; i++) await request(id, { target: "PRODUCT", rescan: true });
    expect((await request(id, { target: "PRODUCT", rescan: true })).status).toBe(429);
    // The saved answer is still there to read.
    expect((await request(id)).status).toBe(200);
  });
});

describe("when a document is scanned again (#798)", () => {
  it("retries after the provider gave no answer", async () => {
    callCloud.mockResolvedValueOnce(null);
    const id = await addDocument();
    expect((await scan(id)).source).toBe("heuristic");
    expect(await savedScans(id)).toBeNull();
    expect((await scan(id)).source).toBe("byok");
    expect(callCloud).toHaveBeenCalledTimes(2);
  });

  it("asks once a provider is set up, but not before", async () => {
    setup.byok = NO_PROVIDER;
    const id = await addDocument();
    for (let i = 0; i <= RATE_LIMITS.documentExtraction.limit; i++) {
      const response = await request(id);
      expect(response.status).toBe(200);
      expect((await response.json()).source).toBe("heuristic");
    }
    expect(callCloud).not.toHaveBeenCalled();
    await signIn();
    setup.byok = CLOUD;
    expect((await scan(id)).source).toBe("byok");
    await scan(id);
    expect(callCloud).toHaveBeenCalledOnce();
  });

  it("asks again when the person asks, and keeps the new answer", async () => {
    const id = await addDocument();
    await scan(id, { target: "CONTRACT" });
    callCloud.mockResolvedValue(JSON.stringify({ title: "Gas plan" }));
    expect((await scan(id, { target: "CONTRACT", rescan: true })).fields.title).toBe("Gas plan");
    expect((await scan(id, { target: "CONTRACT" })).fields.title).toBe("Gas plan");
    expect(callCloud).toHaveBeenCalledTimes(2);
  });

  it("keeps the earlier answer when a repeat scan gets none", async () => {
    const id = await addDocument();
    await scan(id, { target: "CONTRACT" });
    callCloud.mockResolvedValue(null);
    expect((await scan(id, { target: "CONTRACT", rescan: true })).fields.title).toBe("Power plan");
    expect((await scan(id, { target: "CONTRACT" })).fields.title).toBe("Power plan");
  });

  it("scans again after new text was read from the file, or if the saved answer can't be read", async () => {
    const id = await addDocument();
    await scan(id);
    await recordInboxExtractedTextCommand(id);
    expect(await savedScans(id)).toBeNull();
    await db.prisma.inboxDocument.update({ where: { id }, data: { scanResults: '{"PRODUCT":{"fields":1}}' } });
    expect((await scan(id)).source).toBe("byok");
    expect(callCloud).toHaveBeenCalledTimes(2);
  });
});

describe("who can read a saved scan, and how long it lasts (#798)", () => {
  it("refuses signed-out and read-only requests", async () => {
    const id = await addDocument();
    await scan(id);
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await request(id)).status).toBe(401);
    await signIn("READONLY");
    for (const body of [{ target: "PRODUCT" }, { target: "PRODUCT", rescan: true }]) {
      expect((await request(id, body)).status).toBe(403);
    }
    expect(callCloud).toHaveBeenCalledOnce();
  });

  it("refuses an unknown document or type without using the limits", async () => {
    const id = await addDocument();
    for (let i = 0; i <= RATE_LIMITS.documentExtraction.limit; i++) {
      expect((await request("nope")).status).toBe(404);
      expect((await request(id, { target: "TRIP" })).status).toBe(400);
    }
    expect((await request(id)).status).toBe(200);
  });

  it("goes with the document when it's filed, and is never logged", async () => {
    const logs = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const id = await addDocument();
    await scan(id);
    expect(await savedScans(id)).toContain("1299.00");
    const form = new FormData();
    for (const [key, value] of Object.entries({ description: "Dryer", currency: "AUD" })) form.set(key, value);
    expect((await classifyInboxDocument(id, "PRODUCT", form)).error).toBeUndefined();
    expect(await db.prisma.inboxDocument.count()).toBe(0);
    expect(JSON.stringify(logs.flatMap((log) => log.mock.calls))).not.toContain("1299.00");
    logs.forEach((log) => log.mockRestore());
  });
});
