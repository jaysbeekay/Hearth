import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import type { PrismaClient } from "@/generated/prisma/client";
import { assertNotSwitchedOver } from "./notSwitchedOver";
import { strayStagedFiles } from "./strayStagedFiles";

/**
 * Copies the Documents of Warranties and Inventory items onto their staged
 * Items, rows and files (#380). Run it after backfillItems. Rerunnable; the
 * legacy rows and files stay. It refuses to run once Items are canonical.
 */
export async function backfillItemDocuments(prisma: PrismaClient, uploadsPath: string) {
  await assertNotSwitchedOver(prisma);
  let copied = 0;
  let versionLinks = 0;
  let removedStale = 0;
  const missingFiles: string[] = [];
  const seen = new Set<string>();

  async function copyDocument(sourceKind: "PRODUCT" | "INVENTORY_ITEM", ownerId: string, itemId: string, doc: {
    id: string; filename: string; storedName: string; mimeType: string; size: number;
    category: string | null; isImportant: boolean; deletedAt: Date | null;
    supersedesId: string | null; uploadedAt: Date; sha256: string | null;
    kind?: "INVOICE" | "PHOTO" | "MANUAL" | "OTHER"; extractedText?: string | null;
    extractionStatus?: string;
  }) {
    const sourceDir = sourceKind === "PRODUCT" ? "products" : "inventory-items";
    const source = path.join(uploadsPath, sourceDir, path.basename(ownerId), path.basename(doc.storedName));
    const targetDir = path.join(uploadsPath, "items", path.basename(itemId));
    const storedName = `${sourceKind.toLowerCase()}-${doc.id}-${path.basename(doc.storedName)}`;
    const target = path.join(targetDir, storedName);
    await mkdir(targetDir, { recursive: true });
    // A legacy Document whose file is already gone still gets its staged
    // row, as it has a legacy row: one lost file mustn't stop the rest. It
    // is reported here and by the verifier.
    const missing = await stat(source).then(() => false, (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return true;
      throw error;
    });
    if (missing) {
      // Reported whether or not a copy survives: it is the original that is gone, as the verifier counts it.
      missingFiles.push(`${sourceKind}/${doc.id}`);
      // The copy made on an earlier run may be all that is left of the file,
      // under the Item this Document was staged on then. It is brought over
      // before the sweep below removes it as a stray. One already in place is kept.
      const inPlace = await stat(target).then(() => true, () => false);
      const survivor = inPlace ? undefined : (await strayStagedFiles(uploadsPath, [])).find((file) => path.basename(file) === storedName);
      // Under another name first, so a copy cut short is never taken for the file on the next run.
      if (survivor) {
        await copyFile(survivor, `${target}.partial`);
        await rename(`${target}.partial`, target);
      }
    } else try {
      await copyFile(source, target, constants.COPYFILE_EXCL);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const digest = (buffer: Buffer) => createHash("sha256").update(buffer).digest("hex");
      if (digest(await readFile(source)) !== digest(await readFile(target))) {
        throw new Error(`A copied document differs from its original: ${sourceKind}/${doc.id}`);
      }
    }
    const key = { sourceKind_sourceDocumentId: { sourceKind, sourceDocumentId: doc.id } };
    const data = {
      itemId, filename: doc.filename, storedName, mimeType: doc.mimeType, size: doc.size,
      kind: doc.kind ?? "OTHER" as const, extractedText: doc.extractedText ?? null,
      extractionStatus: doc.extractionStatus ?? "PENDING", sha256: doc.sha256,
      category: doc.category, isImportant: doc.isImportant, deletedAt: doc.deletedAt,
      uploadedAt: doc.uploadedAt,
      // Cleared on every run; the pass below restores the links that still
      // exist, so a purged predecessor can't leave a stale link (#445 review).
      supersedesId: null,
    };
    seen.add(`${sourceKind}:${doc.id}`);
    await prisma.itemDocument.upsert({ where: key, create: { id: randomUUID(), sourceKind, sourceDocumentId: doc.id, ...data }, update: data });
    copied++;
  }

  const items = await prisma.item.findMany({ include: { legacyInventories: true } });
  for (const item of items) {
    if (item.legacyProductId) {
      const docs = await prisma.productDocument.findMany({ where: { productId: item.legacyProductId } });
      for (const doc of docs) await copyDocument("PRODUCT", item.legacyProductId, item.id, doc);
    }
    for (const source of item.legacyInventories) {
      const docs = await prisma.inventoryItemDocument.findMany({ where: { inventoryItemId: source.inventoryItemId } });
      for (const doc of docs) await copyDocument("INVENTORY_ITEM", source.inventoryItemId, item.id, doc);
    }
  }
  // #445 review: a staged row whose legacy Document no longer exists (a
  // purge whose stage cleanup failed) is removed with its copied file, so a
  // rerun repairs the stage instead of leaving it for the verifier.
  for (const stale of await prisma.itemDocument.findMany({ select: { id: true, sourceKind: true, sourceDocumentId: true, itemId: true, storedName: true } })) {
    if (seen.has(`${stale.sourceKind}:${stale.sourceDocumentId}`)) continue;
    await prisma.itemDocument.delete({ where: { id: stale.id } });
    await rm(path.join(uploadsPath, "items", path.basename(stale.itemId), path.basename(stale.storedName)), { force: true });
    removedStale++;
  }
  // Version links are set after all rows exist, including those whose
  // predecessor appeared later in iteration order.
  const staged = await prisma.itemDocument.findMany({ select: { id: true, sourceKind: true, sourceDocumentId: true } });
  const bySource = new Map(staged.map((doc) => [`${doc.sourceKind}:${doc.sourceDocumentId}`, doc.id]));
  for (const doc of await prisma.productDocument.findMany({ where: { supersedesId: { not: null } }, select: { id: true, supersedesId: true } })) {
    const id = bySource.get(`PRODUCT:${doc.id}`);
    const predecessor = bySource.get(`PRODUCT:${doc.supersedesId}`);
    if (id && predecessor) { await prisma.itemDocument.update({ where: { id }, data: { supersedesId: predecessor } }); versionLinks++; }
  }
  for (const doc of await prisma.inventoryItemDocument.findMany({ where: { supersedesId: { not: null } }, select: { id: true, supersedesId: true } })) {
    const id = bySource.get(`INVENTORY_ITEM:${doc.id}`);
    const predecessor = bySource.get(`INVENTORY_ITEM:${doc.supersedesId}`);
    if (id && predecessor) { await prisma.itemDocument.update({ where: { id }, data: { supersedesId: predecessor } }); versionLinks++; }
  }
  // Copies no staged row points at any more: a retired Item's, or a
  // Document's old copy after it moved to another Item.
  const strays = await strayStagedFiles(uploadsPath, await prisma.itemDocument.findMany({ select: { itemId: true, storedName: true } }));
  for (const stray of strays) await rm(stray, { force: true });
  return { removedStrayFiles: strays.length, copiedDocuments: copied, restoredVersionLinks: versionLinks, removedStaleDocuments: removedStale, missingLegacyFiles: missingFiles };
}
