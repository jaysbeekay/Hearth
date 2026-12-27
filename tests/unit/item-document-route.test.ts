// #380 part C: the Item Document file route. It opens when Items are
// switched on (or, before that, only as the hidden preview) and never serves
// a Document in Trash or one whose Item is in Trash.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { setAppSetting } from "@/lib/appSettings";
import { addItemDocumentCommand, deleteItemDocumentCommand } from "@/lib/commands/itemDocuments";
import { createItemCommand, deleteItemCommand } from "@/lib/commands/items";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { itemSchema } from "@/lib/validation/item";
import { GET, HEAD } from "@/app/api/items/documents/[id]/route";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));

const db = setupTestDb();
const get = (id: string) => GET(new NextRequest(`http://localhost/api/items/documents/${id}`), { params: Promise.resolve({ id }) });
const request = (id: string, query = "") => new NextRequest(`http://localhost/api/items/documents/${id}${query}`);
const context = (id: string) => ({ params: Promise.resolve({ id }) });
const pdf = () => new File(["%PDF-1.4\nreceipt\n"], "receipt.pdf", { type: "application/pdf" });

let itemId: string;
let documentId: string;
beforeEach(async () => {
  const actorId = (await createTestUser()).id;
  session.user = { id: actorId, role: "READONLY" };
  await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
  itemId = (await createItemCommand(itemSchema.parse({ description: "Fridge" }), actorId)).id;
  documentId = (await addItemDocumentCommand(itemId, { file: pdf() })).id;
});

describe("GET /api/items/documents/[id]", () => {
  it("serves the file to anyone in the household, read-only included", async () => {
    const res = await get(documentId);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toContain("receipt.pdf");
    expect(Buffer.from(await res.arrayBuffer()).toString()).toContain("%PDF-1.4");
  });

  it("serves a PDF inline for the preview only when asked, and never another type", async () => {
    const disposition = async (id: string, query: string) => (await GET(request(id, query), context(id))).headers.get("Content-Disposition");
    expect(await disposition(documentId, "")).toMatch(/^attachment;/);
    expect(await disposition(documentId, "?inline=1")).toMatch(/^inline;/);
    expect(await disposition(documentId, "?inline=true")).toMatch(/^attachment;/);
    // A stored HTML file (however it got there) is never turned into a page on this origin.
    const other = crypto.randomUUID();
    await db.prisma.itemDocument.create({
      data: { id: other, itemId, sourceKind: "ITEM", sourceDocumentId: other, filename: "page.html", storedName: other, mimeType: "text/html", size: 1 },
    });
    const head = await HEAD(request(other, "?inline=1"), context(other));
    expect(head.headers.get("Content-Disposition")).toMatch(/^attachment;/);
  });

  it("answers HEAD with the same headers and no body, and the same refusals", async () => {
    const res = await HEAD(request(documentId, "?inline=1"), context(documentId));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toMatch(/^inline;/);
    expect((await res.arrayBuffer()).byteLength).toBe(0);

    expect((await HEAD(request("nope"), context("nope"))).status).toBe(404);
    await db.prisma.appSetting.deleteMany({ where: { key: ITEMS_CANONICAL_SETTING } });
    expect((await HEAD(request(documentId), context(documentId))).status).toBe(404);
    session.user = null;
    expect((await HEAD(request(documentId), context(documentId))).status).toBe(401);
  });

  it("refuses a signed-out request before looking anything up", async () => {
    session.user = null;
    expect((await get(documentId)).status).toBe(401);
  });

  it("is not found for an unknown id, a Document in Trash, and a Document of an Item in Trash", async () => {
    expect((await get("nope")).status).toBe(404);
    const trashed = (await addItemDocumentCommand(itemId, { file: pdf() })).id;
    await deleteItemDocumentCommand(trashed);
    expect((await get(trashed)).status).toBe(404);
    await deleteItemCommand(itemId);
    expect((await get(documentId)).status).toBe(404);
  });

  it("is closed while Items are switched off and the preview isn't on", async () => {
    await db.prisma.appSetting.deleteMany({ where: { key: ITEMS_CANONICAL_SETTING } });
    expect((await get(documentId)).status).toBe(404);
  });
});
