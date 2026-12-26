// #380 part B: once Items are switched on, the old Product and Inventory
// item write paths refuse, and the jobs that would retire or rebuild Items
// from the old tables stand down. With the switch off they work as before.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { runStageScript } from "../helpers/itemStageScripts";
import { setAppSetting } from "@/lib/appSettings";
import {
  createInventoryItemCommand, deleteInventoryItemCommand, purgeInventoryItem, restoreInventoryItemCommand, updateInventoryItemCommand,
} from "@/lib/commands/inventory";
import {
  deleteDocumentCommand, discardFiledDocument, giveUpExtractedTextCommand, purgeDocument, recordExtractedTextCommand,
  restoreDocumentCommand, setDocumentImportantCommand,
} from "@/lib/commands/documents";
import { documentCommandError } from "@/lib/documents/commandErrors";
import { syncLegacyDocument } from "@/lib/items/syncLegacyDocument";
import { deleteInventoryItem, permanentlyDeleteInventoryItem, restoreInventoryItem } from "@/lib/actions/inventory";
import { deleteProduct } from "@/lib/actions/products";
import { updateItemCommand } from "@/lib/commands/items";
import {
  confirmProductExtractionCommand, createProductCommand, deleteProductCommand, permanentlyDeleteProductCommand, purgeProduct,
  restoreProductCommand, updateProductCommand,
} from "@/lib/commands/products";
import { snoozeRecordCommand, unsnoozeRecordCommand } from "@/lib/commands/snooze";
import { ITEMS_CANONICAL_SETTING, LegacyRecordsRetiredError } from "@/lib/items/canonical";
import { retireOrphanedStages } from "@/lib/items/syncLegacyItem";
import { purgeExpiredTrash } from "@/lib/trash";
import { inventoryItemSchema } from "@/lib/validation/inventory";
import { productSchema } from "@/lib/validation/product";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));

const db = setupTestDb();
const LONG_AGO = new Date("2026-01-01T00:00:00Z");
const switchOn = () => setAppSetting(ITEMS_CANONICAL_SETTING, "1");
const snapshot = async () => ({
  products: await db.prisma.product.findMany({ orderBy: { id: "asc" } }),
  inventory: await db.prisma.inventoryItem.findMany({ orderBy: { id: "asc" } }),
  documents: await db.prisma.productDocument.findMany({ orderBy: { id: "asc" } }),
  inventoryDocuments: await db.prisma.inventoryItemDocument.findMany({ orderBy: { id: "asc" } }),
  itemDocuments: await db.prisma.itemDocument.findMany({ orderBy: { id: "asc" } }),
  items: await db.prisma.item.findMany({ orderBy: { id: "asc" }, include: { warranty: true, legacyInventories: true } }),
});

let actorId: string;
let productId: string;
let inventoryId: string;
let documentId: string;
let inventoryDocumentId: string;
beforeEach(async () => {
  actorId = (await createTestUser()).id;
  session.user = { id: actorId, role: "MEMBER" };
  await setModuleEnabled("INVENTORY", true);
  productId = (await createProductCommand(productSchema.parse({ description: "Oven", warrantyEndDate: "2027-06-01" }), actorId)).id;
  inventoryId = (await createInventoryItemCommand(inventoryItemSchema.parse({ label: "Sofa", category: "FURNITURE" }), actorId)).id;
  documentId = (
    await db.prisma.productDocument.create({
      data: { productId, filename: "receipt.pdf", storedName: "stored.pdf", mimeType: "application/pdf", size: 10 },
    })
  ).id;
  inventoryDocumentId = (
    await db.prisma.inventoryItemDocument.create({
      data: { inventoryItemId: inventoryId, filename: "photo.jpg", storedName: "photo.jpg", mimeType: "image/jpeg", size: 10 },
    })
  ).id;
});

describe("once Items are switched on", () => {
  it("every old Product, Inventory item, Snooze and Document write is refused and changes nothing", async () => {
    await switchOn();
    const before = await snapshot();
    const refused = [
      () => createProductCommand(productSchema.parse({ description: "Kettle" }), actorId),
      () => updateProductCommand(productId, { description: "Changed" }, actorId),
      () => confirmProductExtractionCommand(productId, {}, actorId),
      () => deleteProductCommand(productId),
      () => restoreProductCommand(productId),
      () => permanentlyDeleteProductCommand(productId),
      () => purgeProduct(productId),
      () => createInventoryItemCommand(inventoryItemSchema.parse({ label: "Lamp", category: "FURNITURE" }), actorId),
      () => updateInventoryItemCommand(inventoryId, { label: "Changed" }, actorId),
      () => deleteInventoryItemCommand(inventoryId),
      () => restoreInventoryItemCommand(inventoryId),
      () => purgeInventoryItem(inventoryId),
      () => snoozeRecordCommand("warranty", productId, "2027-01-10", "2027-01-01", actorId),
      () => unsnoozeRecordCommand("warranty", productId),
      () => deleteDocumentCommand("PRODUCT", documentId),
      () => restoreDocumentCommand("PRODUCT", documentId),
      () => setDocumentImportantCommand("PRODUCT", documentId, true),
      () => purgeDocument("PRODUCT", documentId),
      () => discardFiledDocument("PRODUCT", documentId),
      () => deleteDocumentCommand("INVENTORY_ITEM", inventoryDocumentId),
      () => purgeDocument("INVENTORY_ITEM", inventoryDocumentId),
      () => discardFiledDocument("INVENTORY_ITEM", inventoryDocumentId),
    ];
    for (const write of refused) await expect(write()).rejects.toBeInstanceOf(LegacyRecordsRetiredError);
    expect(await snapshot()).toEqual(before);
  });

  it("the refusal reaches a form as a message, not an unexpected error", async () => {
    await switchOn();
    const error = await deleteDocumentCommand("PRODUCT", documentId).catch((e: unknown) => e);
    const moved = { error: "This record has moved to your items. Open it from there." };
    expect(documentCommandError(error)).toEqual(moved);
    expect(await deleteInventoryItem(inventoryId)).toEqual(moved);
    expect(await restoreInventoryItem(inventoryId)).toEqual(moved);
    expect(await permanentlyDeleteInventoryItem(inventoryId)).toEqual(moved);
    expect(await deleteProduct(productId)).toEqual(moved);
  });

  it("a text scan queued before the switch-over records its text on the Item's Document only", async () => {
    const folder = path.join(db.uploadsDir, "products", productId);
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "stored.pdf"), "pdf");
    await syncLegacyDocument("PRODUCT", documentId);
    await switchOn();
    const staged = { sourceKind_sourceDocumentId: { sourceKind: "PRODUCT", sourceDocumentId: documentId } };
    await db.prisma.itemDocument.update({ where: staged, data: { filename: "renamed.pdf", isImportant: true } });
    const legacyBefore = await db.prisma.productDocument.findUniqueOrThrow({ where: { id: documentId } });

    await recordExtractedTextCommand("PRODUCT", documentId, async () => "Receipt text");
    expect(await db.prisma.itemDocument.findUniqueOrThrow({ where: staged })).toMatchObject({
      filename: "renamed.pdf", isImportant: true, extractedText: "Receipt text", extractionStatus: "COMPLETED",
    });

    // A late job doesn't replace text the Document already has.
    await recordExtractedTextCommand("PRODUCT", documentId, async () => null);
    expect(await db.prisma.itemDocument.findUniqueOrThrow({ where: staged })).toMatchObject({ extractedText: "Receipt text", extractionStatus: "COMPLETED" });

    await db.prisma.itemDocument.update({ where: staged, data: { extractionStatus: "PENDING" } });
    await giveUpExtractedTextCommand("PRODUCT", documentId);
    expect(await db.prisma.itemDocument.findUniqueOrThrow({ where: staged })).toMatchObject({ filename: "renamed.pdf", extractionStatus: "FAILED" });
    expect(await db.prisma.productDocument.findUniqueOrThrow({ where: { id: documentId } })).toEqual(legacyBefore);
  });

  it("Trash clean-up leaves old rows in Trash alone, so the Item made from one keeps its edits", async () => {
    await deleteProductCommand(productId);
    await deleteInventoryItemCommand(inventoryId);
    await db.prisma.product.update({ where: { id: productId }, data: { deletedAt: LONG_AGO } });
    await db.prisma.inventoryItem.update({ where: { id: inventoryId }, data: { deletedAt: LONG_AGO } });
    await db.prisma.productDocument.update({ where: { id: documentId }, data: { deletedAt: LONG_AGO } });
    await switchOn();
    const item = await db.prisma.item.findUniqueOrThrow({ where: { legacyProductId: productId } });
    await db.prisma.item.update({ where: { id: item.id }, data: { deletedAt: null } });
    await updateItemCommand(item.id, { description: "Oven, restored and renamed" }, actorId);
    const before = await snapshot();

    await purgeExpiredTrash();
    expect(await snapshot()).toEqual(before);
  });

  it("an Item whose Product is gone is no longer an orphaned stage", async () => {
    await switchOn();
    await db.prisma.product.delete({ where: { id: productId } });
    await retireOrphanedStages();
    expect(await db.prisma.item.count({ where: { legacyProductId: productId } })).toBe(1);
  });

  it("the backfills refuse to run and leave the Items as they are", async () => {
    await switchOn();
    const item = await db.prisma.item.findUniqueOrThrow({ where: { legacyProductId: productId } });
    await updateItemCommand(item.id, { description: "Edited since the switch-over" }, actorId);
    const before = await snapshot();

    for (const script of ["backfill-items", "backfill-item-documents"] as const) {
      const run = runStageScript(db, script);
      expect(run.status).not.toBe(0);
      expect(run.output).toContain("must not run after the switch-over");
    }
    expect(await snapshot()).toEqual(before);
  });
});

describe("before the switch-over", () => {
  it("the old paths still work, and Trash clean-up still retires the staged Item with its Product", async () => {
    await updateProductCommand(productId, { description: "Oven Mk2" }, actorId);
    await snoozeRecordCommand("warranty", productId, "2027-01-10", "2027-01-01", actorId);
    await deleteProductCommand(productId);
    await db.prisma.product.update({ where: { id: productId }, data: { deletedAt: LONG_AGO } });
    await db.prisma.productDocument.delete({ where: { id: documentId } });
    await deleteDocumentCommand("INVENTORY_ITEM", inventoryDocumentId);
    expect((await db.prisma.inventoryItemDocument.findUniqueOrThrow({ where: { id: inventoryDocumentId } })).deletedAt).not.toBeNull();

    await purgeExpiredTrash();
    expect(await db.prisma.product.count()).toBe(0);
    expect(await db.prisma.item.count({ where: { legacyProductId: productId } })).toBe(0);
    expect(runStageScript(db, "backfill-items").status).toBe(0);
  });
});
