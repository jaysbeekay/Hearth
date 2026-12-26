/** #380 staging backfill. Run only against an explicit SQLite copy. */
import { stat } from "node:fs/promises";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import { carriedInventoryState, carriedProductState, mergeItemSources } from "../src/lib/items/mergeSources";
import { assertDisposableTargets, assertNotSwitchedOver } from "./itemStageGuard";

async function main() {
const argument = process.argv[2];
if (!argument || process.argv.length !== 3 || !argument.startsWith("/")) {
  throw new Error("Usage: node --import tsx scripts/backfill-items.ts /absolute/path/to/copy.db");
}
const file = await stat(argument).catch(() => null);
if (!file?.isFile()) throw new Error("Pass an existing local database copy");
assertDisposableTargets([argument]);

const prisma = new PrismaClient({ adapter: new PrismaLibSql({ url: `file:${resolve(argument)}` }) });
let merged = 0;
let standalone = 0;
let conflicts = 0;
let retired = 0;

try {
  await assertNotSwitchedOver(prisma);
  // A purge whose stage cleanup failed leaves a staged Item for a Product
  // that is gone, or a link for an InventoryItem that is gone. Retire them
  // first, so a rerun repairs the stage; surviving InventoryItems get a
  // fresh Item of their own below. Only rows that came from a legacy record
  // are ever removed here.
  // Staged rows are read before their legacy records, so a record added in
  // between can't look like one that is gone.
  const productItems = await prisma.item.findMany({ where: { legacyProductId: { not: null } }, select: { id: true, legacyProductId: true } });
  const productIds = new Set((await prisma.product.findMany({ select: { id: true } })).map((row) => row.id));
  for (const item of productItems) {
    if (productIds.has(item.legacyProductId!)) continue;
    await prisma.item.delete({ where: { id: item.id } });
    retired++;
  }
  const links = await prisma.itemLegacyInventory.findMany({ include: { item: { select: { legacyProductId: true } } } });
  const inventoryIds = new Set((await prisma.inventoryItem.findMany({ select: { id: true } })).map((row) => row.id));
  for (const link of links) {
    if (inventoryIds.has(link.inventoryItemId)) continue;
    await prisma.$transaction(async (tx) => {
      await tx.itemLegacyInventory.delete({ where: { inventoryItemId: link.inventoryItemId } });
      const shared = link.item.legacyProductId || (await tx.itemLegacyInventory.count({ where: { itemId: link.itemId } }));
      if (!shared) await tx.item.delete({ where: { id: link.itemId } });
    });
    retired++;
  }

  const products = await prisma.product.findMany({ include: { warrantyForItems: true } });
  for (const product of products) {
    const inventory = product.warrantyForItems;
    const result = mergeItemSources(
      product,
      inventory.map((source) => ({
        id: source.id,
        createdAt: source.createdAt,
        deletedAt: source.deletedAt,
        description: source.label,
        manufacturer: source.brand,
        model: source.model,
        serialNumber: source.serialNumber,
        purchaseDate: source.purchaseDate,
        price: source.purchasePrice,
        currency: source.currency,
        notes: source.notes,
      })),
    );
    conflicts += result.conflicts.length;
    const preferred = [...inventory].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))[0];
    const carried = carriedProductState(product);
    await prisma.$transaction(async (tx) => {
      const data = {
        ...carried.item,
        description: result.fields.description ?? product.description,
        // Coalesced to null, as in syncLegacyProduct: Prisma skips an
        // undefined field on update, which would leave a value from an
        // InventoryItem that is no longer linked.
        manufacturer: result.fields.manufacturer ?? null,
        model: result.fields.model ?? null,
        vendor: product.vendor,
        serialNumber: result.fields.serialNumber ?? null,
        barcode: product.barcode,
        purchaseDate: result.fields.purchaseDate ?? null,
        price: result.fields.price ?? null,
        currency: result.fields.currency ?? product.currency,
        category: preferred?.category ?? null,
        location: preferred?.location ?? null,
        propertyId: product.propertyId,
        notes: result.fields.notes ?? null,
        createdById: product.createdById, creatorRemoved: product.creatorRemoved,
        deletedAt: result.deletedAt,
        mergeConflictFields: result.conflicts.length ? JSON.stringify(result.conflicts) : null,
      };
      const item = await tx.item.upsert({ where: { legacyProductId: product.id }, create: { id: randomUUID(), legacyProductId: product.id, ...data }, update: data });
      await tx.warranty.upsert({
        where: { itemId: item.id },
        create: { id: randomUUID(), itemId: item.id, legacyProductId: product.id, endDate: product.warrantyEndDate, reminderDaysBefore: product.reminderDaysBefore, registered: inventory.some((source) => source.warrantyRegistered), extended: inventory.some((source) => source.warrantyExtended), ...carried.warranty },
        update: { endDate: product.warrantyEndDate, reminderDaysBefore: product.reminderDaysBefore, registered: inventory.some((source) => source.warrantyRegistered), extended: inventory.some((source) => source.warrantyExtended), ...carried.warranty },
      });
      for (const source of inventory) {
        const previous = await tx.itemLegacyInventory.findUnique({ where: { inventoryItemId: source.id }, include: { item: { select: { legacyProductId: true } } } });
        await tx.itemLegacyInventory.upsert({ where: { inventoryItemId: source.id }, create: { inventoryItemId: source.id, itemId: item.id }, update: { itemId: item.id } });
        // Linked without its mirror: the Item it had of its own is now
        // nobody's (as rehomeInventoryDocuments does at runtime).
        if (previous && previous.itemId !== item.id && !previous.item.legacyProductId && !(await tx.itemLegacyInventory.count({ where: { itemId: previous.itemId } }))) {
          await tx.item.delete({ where: { id: previous.itemId } });
          retired++;
        }
      }
    });
    merged++;
  }

  const unlinked = await prisma.inventoryItem.findMany({ where: { warrantyProductId: null } });
  for (const source of unlinked) {
    await prisma.$transaction(async (tx) => {
      // A link still pointing at a Product's Item (the unlink's mirror
      // failed) is never reused: that Item stays the Product's.
      const link = await tx.itemLegacyInventory.findUnique({ where: { inventoryItemId: source.id }, include: { item: { select: { legacyProductId: true } } } });
      const existing = link && !link.item.legacyProductId ? link : null;
      const data = { ...carriedInventoryState(source), description: source.label, manufacturer: source.brand, model: source.model, serialNumber: source.serialNumber, purchaseDate: source.purchaseDate, price: source.purchasePrice, currency: source.currency, category: source.category, location: source.location, notes: source.notes, createdById: source.createdById, creatorRemoved: source.creatorRemoved, deletedAt: source.deletedAt };
      const item = existing
        ? await tx.item.update({ where: { id: existing.itemId }, data })
        : await tx.item.create({ data: { id: randomUUID(), ...data } });
      await tx.itemLegacyInventory.upsert({ where: { inventoryItemId: source.id }, create: { inventoryItemId: source.id, itemId: item.id }, update: { itemId: item.id } });
    });
    standalone++;
  }
  console.log(JSON.stringify({ retiredOrphans: retired, mergedProducts: merged, unlinkedInventoryItems: standalone, conflictingFields: conflicts, note: "Legacy Documents remain on their source records until the Document cutover." }, null, 2));
} finally {
  await prisma.$disconnect();
}
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
