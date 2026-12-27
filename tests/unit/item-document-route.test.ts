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
import { GET } from "@/app/api/items/documents/[id]/route";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));

const db = setupTestDb();
const get = (id: string) => GET(new NextRequest(`http://localhost/api/items/documents/${id}`), { params: Promise.resolve({ id }) });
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
