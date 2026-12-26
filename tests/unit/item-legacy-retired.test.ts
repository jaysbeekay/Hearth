// #380 part B: once Items are switched on, the old Product and Inventory
// item write paths refuse, and the jobs that would retire or rebuild Items
// from the old tables stand down. With the switch off they work as before.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { runStageScript } from "../helpers/itemStageScripts";
import { setAppSetting } from "@/lib/appSettings";
import {
  createInventoryItemCommand, deleteInventoryItemCommand, purgeInventoryItem, restoreInventoryItemCommand, updateInventoryItemCommand,
} from "@/lib/commands/inventory";
import { deleteDocumentCommand, purgeDocument } from "@/lib/commands/documents";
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

const db = setupTestDb();
const LONG_AGO = new Date("2026-01-01T00:00:00Z");
const switchOn = () => setAppSetting(ITEMS_CANONICAL_SETTING, "1");
const snapshot = async () => ({
  products: await db.prisma.product.findMany({ orderBy: { id: "asc" } }),
  inventory: await db.prisma.inventoryItem.findMany({ orderBy: { id: "asc" } }),
  documents: await db.prisma.productDocument.findMany({ orderBy: { id: "asc" } }),
  items: await db.prisma.item.findMany({ orderBy: { id: "asc" }, include: { warranty: true, legacyInventories: true } }),
});

let actorId: string;
let productId: string;
let inventoryId: string;
let documentId: string;
beforeEach(async () => {
  actorId = (await createTestUser()).id;
  await setModuleEnabled("INVENTORY", true);
  productId = (await createProductCommand(productSchema.parse({ description: "Oven", warrantyEndDate: "2027-06-01" }), actorId)).id;
  inventoryId = (await createInventoryItemCommand(inventoryItemSchema.parse({ label: "Sofa", category: "FURNITURE" }), actorId)).id;
  documentId = (
    await db.prisma.productDocument.create({
      data: { productId, filename: "receipt.pdf", storedName: "stored.pdf", mimeType: "application/pdf", size: 10 },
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
      () => purgeDocument("PRODUCT", documentId),
    ];
    for (const write of refused) await expect(write()).rejects.toBeInstanceOf(LegacyRecordsRetiredError);
    expect(await snapshot()).toEqual(before);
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

    await purgeExpiredTrash();
    expect(await db.prisma.product.count()).toBe(0);
    expect(await db.prisma.item.count({ where: { legacyProductId: productId } })).toBe(0);
    expect(runStageScript(db, "backfill-items").status).toBe(0);
  });
});
