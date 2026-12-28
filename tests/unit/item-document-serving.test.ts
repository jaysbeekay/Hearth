// #380 part C: once Items are switched on, the file route and share links
// serve an Item's Document, by its own id and by the id it had as a
// Warranty's or an Inventory item's Document, and never the old copy.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { GET, HEAD } from "@/app/api/documents/[id]/route";
import { GET as openShared } from "@/app/api/share/[token]/route";
import { createDocumentShareLink, revokeDocumentShareLink } from "@/lib/actions/documentShare";
import { setAppSetting } from "@/lib/appSettings";
import { addDocumentCommand } from "@/lib/commands/documents";
import { addItemDocumentCommand, deleteItemDocumentCommand } from "@/lib/commands/itemDocuments";
import { createInventoryItemCommand } from "@/lib/commands/inventory";
import { createItemCommand, deleteItemCommand } from "@/lib/commands/items";
import { createProductCommand } from "@/lib/commands/products";
import { listActiveShareLinks } from "@/lib/documents/shareLinks";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { inventoryItemSchema } from "@/lib/validation/inventory";
import { itemSchema } from "@/lib/validation/item";
import { productSchema } from "@/lib/validation/product";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string; email: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));

const db = setupTestDb();
const pdf = (text: string, name = "invoice.pdf") => new File([`%PDF-1.4\n${text}\n`], name, { type: "application/pdf" });
const context = (id: string) => ({ params: Promise.resolve({ id }) });
const get = (id: string) => GET(new NextRequest(`http://localhost/api/documents/${id}`), context(id));
const body = async (res: Response) => Buffer.from(await res.arrayBuffer()).toString();
const shared = (path: string) => {
  const token = path.split("/").pop()!;
  return openShared(new NextRequest(`http://localhost${path}`), { params: Promise.resolve({ token }) });
};
const switchOn = () => setAppSetting(ITEMS_CANONICAL_SETTING, "1");

let userId: string;
beforeEach(async () => {
  const user = await createTestUser();
  userId = user.id;
  session.user = { id: user.id, role: "MEMBER", email: user.email };
  await setModuleEnabled("INVENTORY", true);
});

async function warrantyDocument() {
  const product = await createProductCommand(productSchema.parse({ description: "Dishwasher" }), userId);
  const legacy = await addDocumentCommand("PRODUCT", product.id, { file: pdf("warranty") });
  const staged = await db.prisma.itemDocument.findFirstOrThrow({ where: { sourceDocumentId: legacy.id } });
  return { legacy, staged };
}

describe("before the switch-over", () => {
  it("serves the Warranty's Document and not its staged copy", async () => {
    const { legacy, staged } = await warrantyDocument();
    expect(await body(await get(legacy.id))).toContain("warranty");
    expect((await get(staged.id)).status).toBe(404);
    expect(await createDocumentShareLink(staged.id)).toEqual({ error: "Document not found." });
    // A link row that names the staged copy opens nothing either.
    const { hashShareToken } = await import("@/lib/documents/shareLinks");
    const token = "a".repeat(43);
    await db.prisma.documentShareLink.create({
      data: { tokenHash: hashShareToken(token), documentId: staged.id, createdById: userId, expiresAt: new Date(Date.now() + 3600_000) },
    });
    expect((await shared(`/api/share/${token}`)).status).toBe(404);
  });
});

describe("once Items are switched on", () => {
  it("opens the Item's Document by its own id and by the id it had before", async () => {
    const { legacy, staged } = await warrantyDocument();
    await switchOn();
    for (const id of [staged.id, legacy.id]) {
      const res = await get(id);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Disposition")).toContain("invoice.pdf");
      expect(await body(res)).toContain("warranty");
      expect((await HEAD(new NextRequest(`http://localhost/api/documents/${id}`), context(id))).status).toBe(200);
    }
  });

  it("follows the Item's Trash, not the old copy's, and needs no Inventory module", async () => {
    const inventory = await createInventoryItemCommand(inventoryItemSchema.parse({ label: "Drill", category: "TOOL" }), userId);
    const legacy = await addDocumentCommand("INVENTORY_ITEM", inventory.id, { file: pdf("drill") });
    const staged = await db.prisma.itemDocument.findFirstOrThrow({ where: { sourceDocumentId: legacy.id } });
    await switchOn();
    await setModuleEnabled("INVENTORY", false);
    expect(await body(await get(legacy.id))).toContain("drill");

    await deleteItemDocumentCommand(staged.id);
    expect((await get(legacy.id)).status).toBe(404); // the old row is still live
    expect((await get(staged.id)).status).toBe(404);
    await db.prisma.itemDocument.update({ where: { id: staged.id }, data: { deletedAt: null } });
    await deleteItemCommand(staged.itemId);
    expect((await get(legacy.id)).status).toBe(404);
  });

  it("never serves an old copy that has no Item's Document", async () => {
    const { legacy, staged } = await warrantyDocument();
    await switchOn();
    await db.prisma.itemDocument.delete({ where: { id: staged.id } });
    expect((await get(legacy.id)).status).toBe(404);
    expect((await get("missing")).status).toBe(404);
    expect((await HEAD(new NextRequest("http://localhost/api/documents/missing"), context("missing"))).status).toBe(404);
  });

  it("a shared link stops when the Item goes to Trash or its Document is gone, and names it in Trash", async () => {
    const { legacy, staged } = await warrantyDocument();
    const link = await createDocumentShareLink(legacy.id);
    if ("error" in link) throw new Error(link.error);
    await switchOn();
    await deleteItemCommand(staged.itemId);
    expect((await shared(link.path)).status).toBe(404);
    expect((await listActiveShareLinks()).map((l) => [l.filename, l.openCount])).toEqual([["invoice.pdf", 0]]);
    await db.prisma.itemDocument.delete({ where: { id: staged.id } });
    expect((await shared(link.path)).status).toBe(404);
  });

  it("a link made from the old id after the switch-over is for the Item's Document; revoked, expired or signed out it's refused", async () => {
    const { legacy, staged } = await warrantyDocument();
    await switchOn();
    const link = await createDocumentShareLink(legacy.id);
    if ("error" in link) throw new Error(link.error);
    const row = await db.prisma.documentShareLink.findFirstOrThrow();
    expect(row.documentId).toBe(staged.id);
    expect((await shared(link.path)).status).toBe(200);

    await db.prisma.documentShareLink.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await shared(link.path)).status).toBe(404);
    await db.prisma.documentShareLink.update({ where: { id: row.id }, data: { expiresAt: new Date(Date.now() + 3600_000) } });
    expect(await revokeDocumentShareLink(row.id)).toEqual({ success: "Link revoked." });
    expect((await shared(link.path)).status).toBe(404);

    session.user = null;
    await expect(createDocumentShareLink(staged.id)).rejects.toThrow();
  });

  it("keeps serving a Contract's Document, and refuses a signed-out visitor", async () => {
    const contract = await db.prisma.contract.create({ data: { title: "Power", category: "OTHER", provider: "Acme", createdById: userId } });
    const doc = await addDocumentCommand("CONTRACT", contract.id, { file: pdf("contract") });
    const { legacy } = await warrantyDocument();
    await switchOn();
    expect(await body(await get(doc.id))).toContain("contract");
    session.user = null;
    expect((await get(legacy.id)).status).toBe(401);
  });

  it("a link shared before the switch-over still opens, until the Item's Document goes to Trash", async () => {
    const { legacy, staged } = await warrantyDocument();
    const link = await createDocumentShareLink(legacy.id);
    if ("error" in link) throw new Error(link.error);
    await switchOn();
    expect(await body(await shared(link.path))).toContain("warranty");
    expect((await listActiveShareLinks()).map((l) => [l.filename, l.openCount])).toEqual([["invoice.pdf", 1]]);
    await deleteItemDocumentCommand(staged.id);
    expect((await shared(link.path)).status).toBe(404);
  });

  it("shares an Item's own Document; a read-only member can't", async () => {
    await switchOn();
    const item = await createItemCommand(itemSchema.parse({ description: "Kettle" }), userId);
    const doc = await addItemDocumentCommand(item.id, { file: pdf("kettle", "receipt.pdf") });
    const link = await createDocumentShareLink(doc.id);
    if ("error" in link) throw new Error(link.error);
    const res = await shared(link.path);
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment;.*receipt\.pdf/);
    expect(await body(res)).toContain("kettle");
    session.user = { ...session.user!, role: "READONLY" };
    await expect(createDocumentShareLink(doc.id)).rejects.toThrow("read-only");
  });
});
