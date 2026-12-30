// #380: the copy steps the switch-over runs from inside the app. The scripts
// call the same two functions (item-stage-divergence.test.ts runs those).
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { backfillItems } from "@/lib/items/backfillItems";
import { backfillItemDocuments } from "@/lib/items/backfillItemDocuments";
import { itemCutoverReadiness } from "@/lib/items/cutoverReadiness";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { setAppSetting } from "@/lib/appSettings";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const db = setupTestDb();

// Rows written straight to the old tables, as an install that never ran the mirrors has them.
async function household() {
  const user = await createTestUser();
  const fridge = await db.prisma.product.create({ data: { description: "Fridge", currency: "AUD", createdById: user.id } });
  const linked = await db.prisma.inventoryItem.create({ data: { label: "Kitchen fridge", location: "Kitchen", createdById: user.id, warrantyProductId: fridge.id } });
  const ladder = await db.prisma.inventoryItem.create({ data: { label: "Ladder", createdById: user.id } });
  return { fridge, linked, ladder };
}

async function receipt(productId: string, withFile: boolean) {
  if (withFile) {
    const dir = path.join(db.uploadsDir, "products", productId);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "receipt.pdf"), "receipt bytes");
  }
  return db.prisma.productDocument.create({ data: { filename: "receipt.pdf", storedName: "receipt.pdf", mimeType: "application/pdf", size: 13, productId } });
}

describe("the Items copy steps, run from the app", () => {
  it("makes one Item from a Warranty and its Inventory item, one from an Inventory item alone, and copies their Documents", async () => {
    const { fridge, ladder } = await household();
    const document = await receipt(fridge.id, true);

    expect(await backfillItems(db.prisma)).toEqual({ retiredOrphans: 0, mergedProducts: 1, unlinkedInventoryItems: 1, conflictingFields: 1 });
    expect(await backfillItemDocuments(db.prisma, db.uploadsDir)).toEqual({ removedStrayFiles: 0, copiedDocuments: 1, restoredVersionLinks: 0, removedStaleDocuments: 0, missingLegacyFiles: [] });

    const item = await db.prisma.item.findUniqueOrThrow({ where: { legacyProductId: fridge.id }, include: { warranty: true, documents: true } });
    expect(item).toMatchObject({ location: "Kitchen", warranty: { legacyProductId: fridge.id } });
    expect(item.documents).toMatchObject([{ sourceKind: "PRODUCT", sourceDocumentId: document.id }]);
    expect(existsSync(path.join(db.uploadsDir, "items", item.id, item.documents[0].storedName))).toBe(true);
    expect(await db.prisma.itemLegacyInventory.count({ where: { inventoryItemId: ladder.id } })).toBe(1);
    expect(await itemCutoverReadiness()).toMatchObject({ ready: true });

    // A second run changes nothing, and the old records are as they were.
    expect(await backfillItems(db.prisma)).toMatchObject({ retiredOrphans: 0, mergedProducts: 1, unlinkedInventoryItems: 1 });
    expect(await backfillItemDocuments(db.prisma, db.uploadsDir)).toEqual({ removedStrayFiles: 0, copiedDocuments: 1, restoredVersionLinks: 0, removedStaleDocuments: 0, missingLegacyFiles: [] });
    expect(await db.prisma.itemDocument.count()).toBe(1);
    expect(await db.prisma.item.count()).toBe(2);
    expect(await db.prisma.product.count()).toBe(1);
    expect(await db.prisma.inventoryItem.count()).toBe(2);
  });

  it("stops when a copy already there differs from its original", async () => {
    const { fridge } = await household();
    await receipt(fridge.id, true);
    await backfillItems(db.prisma);
    await backfillItemDocuments(db.prisma, db.uploadsDir);
    const copy = await db.prisma.itemDocument.findFirstOrThrow();
    await writeFile(path.join(db.uploadsDir, "items", copy.itemId, copy.storedName), "other bytes");
    await expect(backfillItemDocuments(db.prisma, db.uploadsDir)).rejects.toThrow("A copied document differs from its original");
  });

  it("refuses to run once Items are switched on, and writes nothing", async () => {
    const { fridge } = await household();
    await receipt(fridge.id, true);
    await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
    await expect(backfillItems(db.prisma)).rejects.toThrow("must not run after the switch-over");
    await expect(backfillItemDocuments(db.prisma, db.uploadsDir)).rejects.toThrow("must not run after the switch-over");
    expect(await db.prisma.item.count()).toBe(0);
    expect(await db.prisma.itemDocument.count()).toBe(0);
  });

  it("names a Document whose file is gone, and still copies its row", async () => {
    const { fridge } = await household();
    const document = await receipt(fridge.id, false);
    await backfillItems(db.prisma);
    expect(await backfillItemDocuments(db.prisma, db.uploadsDir)).toMatchObject({ copiedDocuments: 1, missingLegacyFiles: [`PRODUCT/${document.id}`] });
    expect(await db.prisma.itemDocument.count()).toBe(1);
  });

  // Review finding on #1040: the sweep for stray copies deleted the only bytes left.
  it("keeps a Document's last copy when its original is gone and it moves to another Item", async () => {
    const { fridge, ladder } = await household();
    const dir = path.join(db.uploadsDir, "inventory-items", ladder.id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "manual.pdf"), "manual bytes");
    await db.prisma.inventoryItemDocument.create({ data: { filename: "manual.pdf", storedName: "manual.pdf", mimeType: "application/pdf", size: 12, inventoryItemId: ladder.id } });
    await backfillItems(db.prisma);
    await backfillItemDocuments(db.prisma, db.uploadsDir);
    const before = await db.prisma.itemDocument.findFirstOrThrow();

    // The original is lost, and the ladder is then linked to the fridge's Warranty: its Document moves to that Item.
    await rm(path.join(dir, "manual.pdf"));
    await db.prisma.inventoryItem.update({ where: { id: ladder.id }, data: { warrantyProductId: fridge.id } });
    await backfillItems(db.prisma);
    // Still reported: the original is gone, which is what the verifier counts.
    const missing = { missingLegacyFiles: [`INVENTORY_ITEM/${before.sourceDocumentId}`] };
    expect(await backfillItemDocuments(db.prisma, db.uploadsDir)).toMatchObject(missing);

    const after = await db.prisma.itemDocument.findFirstOrThrow();
    expect(after.itemId).not.toBe(before.itemId);
    const kept = path.join(db.uploadsDir, "items", after.itemId, after.storedName);
    const old = path.join(db.uploadsDir, "items", before.itemId, before.storedName);
    expect(await readFile(kept, "utf8")).toBe("manual bytes");
    expect(existsSync(old)).toBe(false);

    // A run that stopped before its sweep leaves both copies: the next one keeps the copy in place and sweeps the other.
    await mkdir(path.dirname(old), { recursive: true });
    await writeFile(old, "manual bytes");
    expect(await backfillItemDocuments(db.prisma, db.uploadsDir)).toMatchObject(missing);
    expect(await readFile(kept, "utf8")).toBe("manual bytes");
    expect(existsSync(old)).toBe(false);
  });
});
