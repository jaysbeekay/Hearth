// #380 cutover gate (docs/item-migration-stage.md): for each way the staged
// mirror can fall behind without anything noticing, the verifier reports it
// and a backfill rerun repairs it.
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { runStageScript } from "../helpers/itemStageScripts";
import { createProductCommand, deleteProductCommand, purgeProduct } from "@/lib/commands/products";
import { syncLegacyDocument } from "@/lib/items/syncLegacyDocument";
import { syncLegacyInventory } from "@/lib/items/syncLegacyItem";
import { withStagedFileMoves } from "@/lib/items/stagedFileMoves";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const db = setupTestDb();
afterEach(() => vi.restoreAllMocks());

const verify = () => runStageScript(db, "verify-item-stage");
function backfill() {
  expect(runStageScript(db, "backfill-items")).toMatchObject({ status: 0 });
  const documents = runStageScript(db, "backfill-item-documents");
  expect(documents.status).toBe(0);
  return documents.output;
}

async function product(description = "Dishwasher") {
  const user = await createTestUser();
  return { user, product: await createProductCommand({ description, currency: "AUD" }, user.id) };
}

async function inventoryItem(userId: string, warrantyProductId: string | null = null) {
  const source = await db.prisma.inventoryItem.create({ data: { label: "Ladder", createdById: userId, warrantyProductId } });
  await db.prisma.$transaction((tx) => syncLegacyInventory(tx, source.id));
  return source;
}

async function document(kind: "PRODUCT" | "INVENTORY_ITEM", ownerId: string, storedName: string, supersedesId?: string) {
  const dir = path.join(db.uploadsDir, kind === "PRODUCT" ? "products" : "inventory-items", ownerId);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, storedName), `bytes of ${storedName}`);
  const data = { filename: storedName, storedName, mimeType: "application/pdf", size: 9, supersedesId };
  return kind === "PRODUCT"
    ? db.prisma.productDocument.create({ data: { ...data, productId: ownerId } })
    : db.prisma.inventoryItemDocument.create({ data: { ...data, inventoryItemId: ownerId } });
}

const stagedDocument = (kind: string, id: string) =>
  db.prisma.itemDocument.findUniqueOrThrow({ where: { sourceKind_sourceDocumentId: { sourceKind: kind, sourceDocumentId: id } } });

describe("staged Document mirrors that fell behind", () => {
  it("a version whose predecessor was never mirrored: reported, then repaired", async () => {
    const { product: owner } = await product();
    const first = await document("PRODUCT", owner.id, "v1.pdf");
    const second = await document("PRODUCT", owner.id, "v2.pdf", first.id);
    // The first version's mirror failed; only the second reached the stage.
    await syncLegacyDocument("PRODUCT", second.id);
    expect((await stagedDocument("PRODUCT", second.id)).supersedesId).toBeNull();

    const missing = verify();
    expect(missing.status).toBe(1);
    expect(missing.output).toContain(`PRODUCT Document ${first.id} is missing or incorrectly owned`);

    backfill();
    expect(verify()).toMatchObject({ status: 0 });
    expect((await stagedDocument("PRODUCT", second.id)).supersedesId).toBe((await stagedDocument("PRODUCT", first.id)).id);

    // The same counts with only the link lost: a row count can't see it.
    await db.prisma.itemDocument.updateMany({ data: { supersedesId: null } });
    const unlinked = verify();
    expect(unlinked.status).toBe(1);
    expect(unlinked.output).toContain(`PRODUCT Document ${second.id} version link differs`);
    backfill();
    expect(verify()).toMatchObject({ status: 0 });
  }, 120_000);

  it("a Product purge whose staged cleanup failed: reported, then repaired", async () => {
    const { user, product: owner } = await product();
    const linked = await inventoryItem(user.id, owner.id);
    const receipt = await document("INVENTORY_ITEM", linked.id, "receipt.pdf");
    await syncLegacyDocument("INVENTORY_ITEM", receipt.id);
    const orphan = await db.prisma.item.findUniqueOrThrow({ where: { legacyProductId: owner.id } });

    await deleteProductCommand(owner.id);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(db.prisma.item, "delete").mockRejectedValueOnce(new Error("database is locked"));
    await purgeProduct(owner.id);
    vi.restoreAllMocks();
    expect(await db.prisma.product.count()).toBe(0);
    expect(await db.prisma.item.count({ where: { id: orphan.id } })).toBe(1);

    const stale = verify();
    expect(stale.status).toBe(1);
    expect(stale.output).toContain("Warranty count 1 differs from Product count 0");
    expect(stale.output).toContain(`InventoryItem ${linked.id} has an incorrect Item link`);

    backfill();
    expect(verify()).toMatchObject({ status: 0 });
    expect(await db.prisma.item.count({ where: { id: orphan.id } })).toBe(0);
    // Its staged copies went with it.
    expect(existsSync(path.join(db.uploadsDir, "items", orphan.id, `inventory_item-${receipt.id}-receipt.pdf`))).toBe(false);
    // The surviving Inventory item has an Item of its own, with its Document.
    const link = await db.prisma.itemLegacyInventory.findUniqueOrThrow({ where: { inventoryItemId: linked.id }, include: { item: true } });
    expect(link.item).toMatchObject({ legacyProductId: null, description: "Ladder" });
    expect((await stagedDocument("INVENTORY_ITEM", receipt.id)).itemId).toBe(link.itemId);
  }, 120_000);

  it("an Inventory item unlinked, linked or purged without its mirror: reported, then repaired", async () => {
    const { user, product: owner } = await product();
    const unlinked = await inventoryItem(user.id, owner.id);
    const receipt = await document("INVENTORY_ITEM", unlinked.id, "receipt.pdf");
    await syncLegacyDocument("INVENTORY_ITEM", receipt.id);
    const sharedCopy = path.join(db.uploadsDir, "items", (await stagedDocument("INVENTORY_ITEM", receipt.id)).itemId, `inventory_item-${receipt.id}-receipt.pdf`);
    const purged = await inventoryItem(user.id);
    await db.prisma.inventoryItem.update({ where: { id: unlinked.id }, data: { warrantyProductId: null } });
    await db.prisma.inventoryItem.delete({ where: { id: purged.id } });

    const stale = verify();
    expect(stale.status).toBe(1);
    expect(stale.output).toContain(`InventoryItem ${unlinked.id} has an incorrect Item link`);
    expect(stale.output).toContain("Inventory link count 2 differs from InventoryItem count 1");

    backfill();
    expect(verify()).toMatchObject({ status: 0 });
    // The Product's Item is still the Product's; the Inventory item got its own.
    // It no longer carries the unlinked Inventory item's category.
    expect(await db.prisma.item.findUniqueOrThrow({ where: { legacyProductId: owner.id } })).toMatchObject({ description: "Dishwasher", category: null });
    expect(await db.prisma.item.count()).toBe(2);
    // Its Document's copy moved with it; the old copy isn't left behind.
    expect(existsSync(sharedCopy)).toBe(false);

    // And the other way: linked again, without the mirror.
    await db.prisma.inventoryItem.update({ where: { id: unlinked.id }, data: { warrantyProductId: owner.id } });
    expect(verify().status).toBe(1);
    backfill();
    expect(verify()).toMatchObject({ status: 0 });
    expect(await db.prisma.item.count()).toBe(1);
    expect(existsSync(sharedCopy)).toBe(true);
  }, 180_000);

  it("a queued file copy that failed after the write committed: reported, then repaired", async () => {
    const { user, product: owner } = await product();
    const source = await inventoryItem(user.id);
    const receipt = await document("INVENTORY_ITEM", source.id, "receipt.pdf");
    await syncLegacyDocument("INVENTORY_ITEM", receipt.id);
    const before = await stagedDocument("INVENTORY_ITEM", receipt.id);

    // The staged copy is gone when the item is linked to the Product, so the
    // copy queued for after the commit fails. The legacy write still lands.
    await rm(path.join(db.uploadsDir, "items", before.itemId, before.storedName));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await withStagedFileMoves(() => db.prisma.$transaction(async (tx) => {
      await tx.inventoryItem.update({ where: { id: source.id }, data: { warrantyProductId: owner.id } });
      await syncLegacyInventory(tx, source.id, null);
    }));
    expect(error).toHaveBeenCalledWith(expect.stringContaining("couldn't copy staged Document"), before.id, expect.anything());
    const after = await stagedDocument("INVENTORY_ITEM", receipt.id);
    expect(after.itemId).not.toBe(before.itemId);

    const stale = verify();
    expect(stale.status).toBe(1);
    expect(stale.output).toContain(`INVENTORY_ITEM Document ${receipt.id} file cannot be read`);

    backfill();
    expect(verify()).toMatchObject({ status: 0 });
    expect(existsSync(path.join(db.uploadsDir, "items", after.itemId, after.storedName))).toBe(true);
  }, 120_000);

  it("a legacy Document whose own file is gone doesn't stop the backfill, and has to be accepted by count", async () => {
    const { product: owner } = await product();
    const lost = await document("PRODUCT", owner.id, "lost.pdf");
    const kept = await document("PRODUCT", owner.id, "kept.pdf");
    await rm(path.join(db.uploadsDir, "products", owner.id, "lost.pdf"));

    expect(backfill()).toContain(`PRODUCT/${lost.id}`);
    // Both rows are staged, and the file that exists was copied.
    const stagedKept = await stagedDocument("PRODUCT", kept.id);
    await stagedDocument("PRODUCT", lost.id);
    expect(existsSync(path.join(db.uploadsDir, "items", stagedKept.itemId, stagedKept.storedName))).toBe(true);

    // A wrong uploads path looks just like this, so the verifier fails
    // until the operator accepts the exact number of lost files.
    const unaccepted = verify();
    expect(unaccepted.status).toBe(1);
    expect(unaccepted.output).toContain("1 legacy Document file(s) are missing");
    expect(runStageScript(db, "verify-item-stage", { ITEM_STAGE_ACCEPT_MISSING_FILES: "2" }).status).toBe(1);
    const accepted = runStageScript(db, "verify-item-stage", { ITEM_STAGE_ACCEPT_MISSING_FILES: "1" });
    expect(accepted.status).toBe(0);
    expect(JSON.parse(accepted.stdout).missingLegacyFiles).toEqual([`PRODUCT/${lost.id}`]);
  }, 120_000);
});
