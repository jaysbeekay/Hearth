// #380 part C: once Items are switched on, a Warranty or an Inventory item
// saved from an upload or the Inbox becomes an Item, with the file as its
// Document.
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { auth } from "@/lib/auth";
import { attachInboxDocumentAsVersion, classifyInboxDocument, importInventoryItem, importProduct, saveToInbox } from "@/lib/actions/import";
import { addDocumentCommand } from "@/lib/commands/documents";
import { addItemDocumentCommand, deleteItemDocumentCommand } from "@/lib/commands/itemDocuments";
import { createItemCommand, deleteItemCommand } from "@/lib/commands/items";
import { createProductCommand } from "@/lib/commands/products";
import { findDocumentsByHash, findDocumentsByHashBatch } from "@/lib/documents/documentQueries";
import { setAppSetting } from "@/lib/appSettings";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { itemSchema } from "@/lib/validation/item";
import { productSchema } from "@/lib/validation/product";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const db = setupTestDb();
const pdf = (name: string) => new File(["%PDF-1.4\nreceipt\n"], name, { type: "application/pdf" });
function form(values: Record<string, string | File>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(values)) fd.append(key, value);
  return fd;
}
const signIn = (id: string, role = "MEMBER") => vi.mocked(auth).mockResolvedValue({ user: { id, role } } as never);

let userId: string;
beforeEach(async () => {
  userId = (await createTestUser()).id;
  signIn(userId);
});

describe("before the switch-over", () => {
  it("saves a Warranty and an Inventory item, and no Item-born Item", async () => {
    await setModuleEnabled("INVENTORY", true);
    const warranty = await importProduct(form({ description: "Dishwasher" }));
    const inventory = await importInventoryItem(form({ label: "Drill", category: "TOOL" }));
    expect(warranty.href).toBe(`/products/${warranty.id}`);
    expect(inventory.href).toBe(`/inventory/${inventory.id}`);
    expect(await db.prisma.product.count()).toBe(1);
    expect(await db.prisma.inventoryItem.count()).toBe(1);
    // Only the two staged copies exist.
    expect(await db.prisma.item.count({ where: { legacyProductId: null, legacyInventories: { none: {} } } })).toBe(0);
  });
});

describe("once Items are switched on", () => {
  beforeEach(() => setAppSetting(ITEMS_CANONICAL_SETTING, "1"));

  it("a Warranty form saves an Item with a Warranty and its invoice", async () => {
    const result = await importProduct(
      form({ description: "Dishwasher", manufacturer: "Washco", price: "899", warrantyEndDate: "2031-05-01", file: pdf("invoice.pdf") }),
    );
    expect(result).toMatchObject({ success: "Saved", href: `/items/${result.id}` });
    const item = await db.prisma.item.findUniqueOrThrow({ where: { id: result.id }, include: { warranty: true, documents: true } });
    expect(item).toMatchObject({ description: "Dishwasher", manufacturer: "Washco", price: 899, createdById: userId });
    expect(item.warranty?.endDate?.toISOString().slice(0, 10)).toBe("2031-05-01");
    expect(item.documents.map((d) => [d.filename, d.kind, d.category, d.sourceKind])).toEqual([["invoice.pdf", "INVOICE", "INVOICE", "ITEM"]]);
    expect(existsSync(path.join(db.uploadsDir, "items", item.id, item.documents[0].storedName))).toBe(true);
    expect(await db.prisma.product.count()).toBe(0);
  });

  it("an Inventory form saves an Item without a Warranty, with the Inventory module off", async () => {
    await setModuleEnabled("INVENTORY", false);
    const result = await importInventoryItem(
      form({ label: "Drill", category: "TOOL", brand: "Boreco", purchasePrice: "250", currency: "EUR", file: pdf("receipt.pdf") }),
    );
    expect(result.href).toBe(`/items/${result.id}`);
    const item = await db.prisma.item.findUniqueOrThrow({ where: { id: result.id }, include: { warranty: true, documents: true } });
    expect(item).toMatchObject({ description: "Drill", category: "TOOL", manufacturer: "Boreco", price: 250, currency: "EUR" });
    expect(item.warranty).toBeNull();
    // A receipt is read for Search, as one added on the Item's page is.
    expect(item.documents.map((d) => [d.filename, d.category, d.kind, d.extractionStatus])).toEqual([
      ["receipt.pdf", "RECEIPT", "INVOICE", "PENDING"],
    ]);
    expect(await db.prisma.inventoryItem.count()).toBe(0);
  });

  it("says what is wrong with the form, and saves nothing", async () => {
    expect((await importProduct(form({ description: "" }))).error).toBeTruthy();
    expect((await importInventoryItem(form({ label: "", category: "TOOL" }))).error).toBeTruthy();
    expect(await db.prisma.item.count()).toBe(0);
  });

  it("refuses a file whose bytes don't match its type before saving anything", async () => {
    const fake = new File(["not a pdf"], "invoice.pdf", { type: "application/pdf" });
    expect((await importProduct(form({ description: "Dishwasher", file: fake }))).error).toBeTruthy();
    expect(await db.prisma.item.count()).toBe(0);
  });

  it("refuses a read-only member and a signed-out visitor", async () => {
    signIn(userId, "READONLY");
    await expect(importProduct(form({ description: "Dishwasher" }))).rejects.toThrow("read-only");
    await expect(importInventoryItem(form({ label: "Drill", category: "TOOL" }))).rejects.toThrow("read-only");
    vi.mocked(auth).mockResolvedValue(null as never);
    await expect(importProduct(form({ description: "Dishwasher" }))).rejects.toThrow("Not signed in");
    expect(await db.prisma.item.count()).toBe(0);
  });

  it("files an Inbox document as an Item, and it leaves the Inbox", async () => {
    await saveToInbox(form({ file: pdf("kettle-receipt.pdf") }));
    const inbox = await db.prisma.inboxDocument.findFirstOrThrow();

    const result = await classifyInboxDocument(inbox.id, "PRODUCT", form({ description: "Kettle" }));
    expect(result.href).toBe(`/items/${result.id}`);
    expect(await db.prisma.inboxDocument.count()).toBe(0);
    const documents = await db.prisma.itemDocument.findMany({ where: { itemId: result.id } });
    expect(documents.map((d) => d.filename)).toEqual(["kettle-receipt.pdf"]);
  });

  it("takes the text the Inbox already read along, from either form", async () => {
    for (const [type, fields] of [
      ["PRODUCT", { description: "Kettle" }],
      ["INVENTORY", { label: "Drill", category: "TOOL" }],
    ] as const) {
      await saveToInbox(form({ file: pdf(`${type}.pdf`) }));
      const inbox = await db.prisma.inboxDocument.findFirstOrThrow();
      await db.prisma.inboxDocument.update({ where: { id: inbox.id }, data: { extractedText: "two year guarantee" } });

      const result = await classifyInboxDocument(inbox.id, type, form(fields));
      const [document] = await db.prisma.itemDocument.findMany({ where: { itemId: result.id } });
      expect(document).toMatchObject({ extractedText: "two year guarantee", extractionStatus: "COMPLETED" });
      expect(await db.prisma.inboxDocument.count()).toBe(0);
    }
  });
});

describe("a file that is already saved", () => {
  async function inboxed(name = "copy.pdf") {
    await saveToInbox(form({ file: pdf(name) }));
    return db.prisma.inboxDocument.findFirstOrThrow({ orderBy: { uploadedAt: "desc" } });
  }

  it("matches the Warranty's Document before the switch-over, and the Item's after", async () => {
    const product = await createProductCommand(productSchema.parse({ description: "Dishwasher" }), userId);
    const legacy = await addDocumentCommand("PRODUCT", product.id, { file: pdf("invoice.pdf") });
    const sha256 = legacy.sha256!;
    expect((await findDocumentsByHash(sha256)).map((m) => [m.kind, m.ownerId])).toEqual([["PRODUCT", product.id]]);

    await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
    const staged = await db.prisma.itemDocument.findFirstOrThrow({ where: { sourceDocumentId: legacy.id } });
    const expected = [{ kind: "ITEM", id: staged.id, ownerId: staged.itemId, filename: "invoice.pdf" }];
    expect(await findDocumentsByHash(sha256)).toMatchObject(expected);
    expect((await findDocumentsByHash(sha256)).length).toBe(1);
    expect((await findDocumentsByHashBatch([sha256, "none"])).get(sha256)).toMatchObject(expected);
    expect((await findDocumentsByHashBatch([sha256, "none"])).get("none")).toEqual([]);
  });

  describe("once Items are switched on", () => {
    let itemId: string;
    let oldId: string;
    beforeEach(async () => {
      await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
      itemId = (await createItemCommand(itemSchema.parse({ description: "Kettle" }), userId)).id;
      oldId = (await addItemDocumentCommand(itemId, { file: pdf("old.pdf"), category: "RECEIPT" })).id;
    });

    it("an Inbox upload of the same file is a possible duplicate of the Item's Document", async () => {
      const doc = await inboxed();
      expect(doc.status).toBe("POSSIBLE_DUPLICATE");
    });

    it("attaches the Inbox document as a new version of the Item's Document", async () => {
      const doc = await inboxed();
      expect(await attachInboxDocumentAsVersion(doc.id, "ITEM", itemId, oldId)).toEqual({ success: "Attached as a new version." });
      const newer = await db.prisma.itemDocument.findFirstOrThrow({ where: { supersedesId: oldId } });
      expect(newer).toMatchObject({ itemId, filename: "copy.pdf", category: "RECEIPT", sourceKind: "ITEM" });
      expect(existsSync(path.join(db.uploadsDir, "items", itemId, newer.storedName))).toBe(true);
      expect(await db.prisma.inboxDocument.count()).toBe(0);
    });

    it("refuses another Item's Document, one in Trash, one that doesn't exist and an unknown kind", async () => {
      const doc = await inboxed();
      const other = (await createItemCommand(itemSchema.parse({ description: "Toaster" }), userId)).id;
      expect(await attachInboxDocumentAsVersion(doc.id, "ITEM", other, oldId)).toEqual({ error: "Document not found." });
      expect(await attachInboxDocumentAsVersion(doc.id, "ITEM", itemId, "missing")).toEqual({ error: "Document not found." });
      expect(await attachInboxDocumentAsVersion(doc.id, "TRADE" as never, itemId, oldId)).toEqual({ error: "Document not found." });
      expect(await attachInboxDocumentAsVersion({} as never, "ITEM", itemId, oldId)).toEqual({ error: "Document not found." });
      await deleteItemDocumentCommand(oldId);
      expect(await attachInboxDocumentAsVersion(doc.id, "ITEM", itemId, oldId)).toEqual({ error: "Document not found." });
      expect(await db.prisma.itemDocument.count()).toBe(1);
      expect(await db.prisma.inboxDocument.count()).toBe(1);
    });

    it("doesn't match a Document in Trash, or one on an Item in Trash", async () => {
      const { sha256 } = await db.prisma.itemDocument.findUniqueOrThrow({ where: { id: oldId } });
      await deleteItemDocumentCommand(oldId);
      expect(await findDocumentsByHash(sha256!)).toEqual([]);
      await db.prisma.itemDocument.update({ where: { id: oldId }, data: { deletedAt: null } });
      expect((await findDocumentsByHash(sha256!)).length).toBe(1);
      await deleteItemCommand(itemId);
      expect(await findDocumentsByHash(sha256!)).toEqual([]);
      expect((await findDocumentsByHashBatch([sha256!])).get(sha256!)).toEqual([]);
    });

    it("refuses a read-only member and a signed-out visitor", async () => {
      const doc = await inboxed();
      vi.mocked(auth).mockResolvedValue(null as never);
      await expect(attachInboxDocumentAsVersion(doc.id, "ITEM", itemId, oldId)).rejects.toThrow("Not signed in");
      signIn(userId, "READONLY");
      await expect(attachInboxDocumentAsVersion(doc.id, "ITEM", itemId, oldId)).rejects.toThrow("read-only");
      expect(await db.prisma.itemDocument.count()).toBe(1);
    });

    it("takes the new version back, row and file, when it couldn't leave the Inbox", async () => {
      const doc = await inboxed();
      await db.prisma.$executeRawUnsafe(
        `CREATE TRIGGER keep_inbox BEFORE DELETE ON inbox_documents BEGIN SELECT RAISE(ABORT, 'locked'); END`,
      );
      try {
        await expect(attachInboxDocumentAsVersion(doc.id, "ITEM", itemId, oldId)).rejects.toThrow();
      } finally {
        await db.prisma.$executeRawUnsafe("DROP TRIGGER keep_inbox");
      }
      expect(await db.prisma.itemDocument.count()).toBe(1);
      expect(readdirSync(path.join(db.uploadsDir, "items", itemId)).length).toBe(1);
      expect(await db.prisma.inboxDocument.count()).toBe(1);
    });
  });

  it("refuses to attach to an Item's Document before the switch-over", async () => {
    const product = await createProductCommand(productSchema.parse({ description: "Dishwasher" }), userId);
    const legacy = await addDocumentCommand("PRODUCT", product.id, { file: pdf("invoice.pdf") });
    const staged = await db.prisma.itemDocument.findFirstOrThrow({ where: { sourceDocumentId: legacy.id } });
    const doc = await inboxed();
    expect(await attachInboxDocumentAsVersion(doc.id, "ITEM", staged.itemId, staged.id)).toEqual({ error: "Items aren't switched on yet." });
    expect(await db.prisma.itemDocument.count()).toBe(1);
    expect(await db.prisma.inboxDocument.count()).toBe(1);
  });
});
