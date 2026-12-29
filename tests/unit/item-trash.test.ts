// #380 part C: Items and their Documents in Recently deleted, once Items are
// switched on: listed, restored, deleted permanently and purged after 30 days.
import { existsSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { permanentlyDeleteItemDocumentAction } from "@/lib/actions/items";
import { setAppSetting } from "@/lib/appSettings";
import { addItemDocumentCommand, deleteItemDocumentCommand } from "@/lib/commands/itemDocuments";
import { addDocumentCommand } from "@/lib/commands/documents";
import { createInventoryItemCommand } from "@/lib/commands/inventory";
import { createItemCommand, deleteItemCommand, permanentlyDeleteItemCommand, purgeItem } from "@/lib/commands/items";
import { RecordNotInTrashError } from "@/lib/commands/shared";
import { createProductCommand, deleteProductCommand } from "@/lib/commands/products";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { getTrashEntries, purgeExpiredTrash, TRASH_RETENTION_DAYS } from "@/lib/trash";
import { inventoryItemSchema } from "@/lib/validation/inventory";
import { itemSchema } from "@/lib/validation/item";
import { productSchema } from "@/lib/validation/product";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));

const db = setupTestDb();
const DAY = 24 * 60 * 60 * 1000;
const pdf = (name: string) => new File(["%PDF-1.4\nmanual\n"], name, { type: "application/pdf" });
const item = (description: string) => itemSchema.parse({ description, manufacturer: "Coolco" });
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
const listed = async () => (await getTrashEntries()).map((e) => [e.domain, e.label, e.subtitle]);
const fileOf = (itemId: string, storedName: string) => path.join(db.uploadsDir, "items", itemId, storedName);

let actorId: string;
beforeEach(async () => {
  actorId = (await createTestUser()).id;
  session.user = { id: actorId, role: "MEMBER" };
});
const switchOn = () => setAppSetting(ITEMS_CANONICAL_SETTING, "1");

describe("once Items are switched on", () => {
  it("lists Items and their Documents in Trash, and no longer the Warranties left in the old table", async () => {
    const product = await createProductCommand(productSchema.parse({ description: "Old oven" }), actorId);
    await deleteProductCommand(product.id);
    expect(await listed()).toEqual([["product", "Old oven", null]]);

    await switchOn();
    const fridge = await createItemCommand(item("Fridge"), actorId);
    const kettle = await createItemCommand(item("Kettle"), actorId);
    const manual = await addItemDocumentCommand(fridge.id, { file: pdf("manual.pdf") });
    await addItemDocumentCommand(fridge.id, { file: pdf("kept.pdf") });
    await deleteItemDocumentCommand(manual.id);
    await deleteItemCommand(kettle.id);

    const entries = await listed();
    expect(entries).toContainEqual(["item", "Kettle", "Coolco"]);
    expect(entries).toContainEqual(["itemDocument", "manual.pdf", "Fridge"]);
    // The staged copy of the old Warranty is an Item in Trash now; the Product row itself is not listed.
    expect(entries.filter(([domain]) => domain === "product")).toEqual([]);
    expect(entries.filter(([, label]) => label === "Old oven")).toEqual([["item", "Old oven", null]]);
    expect(entries.filter(([, label]) => label === "kept.pdf")).toEqual([]);
  });

  it("purges an Item's Document after 30 days, file included, and keeps one inside the window", async () => {
    await switchOn();
    const fridge = await createItemCommand(item("Fridge"), actorId);
    const old = await addItemDocumentCommand(fridge.id, { file: pdf("old.pdf") });
    const recent = await addItemDocumentCommand(fridge.id, { file: pdf("recent.pdf") });
    const live = await addItemDocumentCommand(fridge.id, { file: pdf("live.pdf") });
    await db.prisma.itemDocument.update({ where: { id: old.id }, data: { deletedAt: daysAgo(TRASH_RETENTION_DAYS + 1) } });
    await db.prisma.itemDocument.update({ where: { id: recent.id }, data: { deletedAt: daysAgo(TRASH_RETENTION_DAYS - 1) } });
    expect(existsSync(fileOf(fridge.id, old.storedName))).toBe(true);

    await purgeExpiredTrash();

    expect((await db.prisma.itemDocument.findMany({ orderBy: { filename: "asc" } })).map((d) => d.filename)).toEqual(["live.pdf", "recent.pdf"]);
    expect(existsSync(fileOf(fridge.id, old.storedName))).toBe(false);
    expect(existsSync(fileOf(fridge.id, recent.storedName))).toBe(true);
    expect(existsSync(fileOf(fridge.id, live.storedName))).toBe(true);
  });

  it("purges an Item after 30 days with its Warranty, Documents and files, and keeps one inside the window", async () => {
    await switchOn();
    const gone = await createItemCommand(itemSchema.parse({ description: "Gone", hasWarranty: "true", warrantyEndDate: "2030-01-01" }), actorId);
    const kept = await createItemCommand(item("Kept"), actorId);
    const doc = await addItemDocumentCommand(gone.id, { file: pdf("receipt.pdf") });
    const trashedDoc = await addItemDocumentCommand(gone.id, { file: pdf("trashed.pdf") });
    await db.prisma.itemDocument.update({ where: { id: trashedDoc.id }, data: { deletedAt: daysAgo(TRASH_RETENTION_DAYS + 2) } });
    await db.prisma.item.update({ where: { id: gone.id }, data: { deletedAt: daysAgo(TRASH_RETENTION_DAYS + 1) } });
    await db.prisma.item.update({ where: { id: kept.id }, data: { deletedAt: daysAgo(TRASH_RETENTION_DAYS - 1) } });

    await purgeExpiredTrash();

    expect((await db.prisma.item.findMany()).map((i) => i.description)).toEqual(["Kept"]);
    expect(await db.prisma.warranty.count()).toBe(0);
    expect(await db.prisma.itemDocument.count()).toBe(0);
    expect(existsSync(fileOf(gone.id, doc.storedName))).toBe(false);
    expect(existsSync(fileOf(gone.id, trashedDoc.storedName))).toBe(false);
    // A second run finds nothing left to do.
    await expect(purgeExpiredTrash()).resolves.toBeUndefined();
  });

  it("purging an Item takes the original rows and files of Documents that came from its Warranty", async () => {
    const product = await createProductCommand(productSchema.parse({ description: "Old oven" }), actorId);
    const original = await addDocumentCommand("PRODUCT", product.id, { file: pdf("receipt.pdf") });
    const originalFile = path.join(db.uploadsDir, "products", product.id, original.storedName);
    expect(existsSync(originalFile)).toBe(true);
    await switchOn();
    const staged = await db.prisma.item.findFirstOrThrow({ where: { legacyProductId: product.id } });
    expect(await db.prisma.itemDocument.count({ where: { itemId: staged.id } })).toBe(1);

    // Deleted a moment ago, so the 30-day clean-up leaves the Item, its Document and the original alone (#534).
    await deleteItemCommand(staged.id);
    await expect(purgeItem(staged.id, { deletedBefore: daysAgo(TRASH_RETENTION_DAYS) })).rejects.toBeInstanceOf(RecordNotInTrashError);
    await purgeExpiredTrash();
    expect(await db.prisma.item.count()).toBe(1);
    expect(await db.prisma.productDocument.count()).toBe(1);
    expect(existsSync(originalFile)).toBe(true);

    await db.prisma.item.update({ where: { id: staged.id }, data: { deletedAt: daysAgo(TRASH_RETENTION_DAYS + 1) } });
    await purgeExpiredTrash();
    expect(await db.prisma.item.count()).toBe(0);
    expect(await db.prisma.itemDocument.count()).toBe(0);
    expect(await db.prisma.productDocument.count()).toBe(0);
    expect(existsSync(originalFile)).toBe(false);
  });

  it("Delete permanently on an Item takes the original of a Document that came from an Inventory item", async () => {
    await setModuleEnabled("INVENTORY", true);
    const drill = await createInventoryItemCommand(inventoryItemSchema.parse({ label: "Drill", category: "TOOL" }), actorId);
    const original = await addDocumentCommand("INVENTORY_ITEM", drill.id, { file: pdf("manual.pdf") });
    const originalFile = path.join(db.uploadsDir, "inventory-items", drill.id, original.storedName);
    expect(existsSync(originalFile)).toBe(true);
    await switchOn();
    const link = await db.prisma.itemLegacyInventory.findUniqueOrThrow({ where: { inventoryItemId: drill.id } });
    expect(await db.prisma.itemDocument.count({ where: { itemId: link.itemId } })).toBe(1);

    await deleteItemCommand(link.itemId);
    await permanentlyDeleteItemCommand(link.itemId);

    expect(await db.prisma.item.count()).toBe(0);
    expect(await db.prisma.inventoryItemDocument.count()).toBe(0);
    expect(existsSync(originalFile)).toBe(false);
  });

  it("Delete permanently removes a Document in Trash, and refuses a live one, an unknown id, read-only and signed-out", async () => {
    await switchOn();
    const fridge = await createItemCommand(item("Fridge"), actorId);
    const doc = await addItemDocumentCommand(fridge.id, { file: pdf("manual.pdf") });

    expect(await permanentlyDeleteItemDocumentAction(doc.id)).toEqual({
      error: "Only a document in Recently deleted can be deleted permanently.",
    });
    expect(await permanentlyDeleteItemDocumentAction("nope")).toEqual({ error: "Document not found." });
    await deleteItemDocumentCommand(doc.id);
    session.user = { id: actorId, role: "READONLY" };
    await expect(permanentlyDeleteItemDocumentAction(doc.id)).rejects.toThrow("read-only");
    session.user = null;
    await expect(permanentlyDeleteItemDocumentAction(doc.id)).rejects.toThrow("Not signed in");
    expect(await db.prisma.itemDocument.count()).toBe(1);

    session.user = { id: actorId, role: "MEMBER" };
    expect(await permanentlyDeleteItemDocumentAction(doc.id)).toEqual({ success: "Deleted permanently." });
    expect(await db.prisma.itemDocument.count()).toBe(0);
    expect(existsSync(fileOf(fridge.id, doc.storedName))).toBe(false);
  });
});

describe("before the switch-over", () => {
  it("Trash neither lists nor purges staged Items, and Delete permanently is refused", async () => {
    const staged = await db.prisma.item.create({ data: { description: "Staged", createdById: actorId, deletedAt: daysAgo(TRASH_RETENTION_DAYS + 5) } });
    const id = crypto.randomUUID();
    await db.prisma.itemDocument.create({
      data: { id, itemId: staged.id, sourceKind: "ITEM", sourceDocumentId: id, filename: "a.pdf", storedName: id, mimeType: "application/pdf", size: 1, deletedAt: daysAgo(TRASH_RETENTION_DAYS + 5) },
    });

    expect(await listed()).toEqual([]);
    await purgeExpiredTrash();
    expect(await db.prisma.item.count()).toBe(1);
    expect(await db.prisma.itemDocument.count()).toBe(1);
    expect(await permanentlyDeleteItemDocumentAction(id)).toEqual({ error: "Items aren't switched on yet." });
  });
});
