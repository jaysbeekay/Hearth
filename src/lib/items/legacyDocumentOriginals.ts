import { documentStoreFor } from "@/lib/storage";
import type { Prisma } from "@/generated/prisma/client";

export type LegacyOriginalFile = { kind: "PRODUCT" | "INVENTORY_ITEM"; ownerId: string; storedName: string };

// A Document that came from a Warranty or an Inventory item still has its
// original row and file, which nothing writes any more. A permanent delete
// takes the row in the same transaction, so the Document can't stay behind
// in the old table (or in Search) once the Item's copy is gone. Returns the
// file to remove afterwards.
export async function deleteLegacyOriginal(
  sourceKind: string,
  sourceDocumentId: string,
  tx: Prisma.TransactionClient,
): Promise<LegacyOriginalFile | null> {
  if (sourceKind === "PRODUCT") {
    const original = await tx.productDocument.findUnique({ where: { id: sourceDocumentId } });
    if (!original) return null;
    await tx.productDocument.delete({ where: { id: sourceDocumentId } });
    return { kind: "PRODUCT", ownerId: original.productId, storedName: original.storedName };
  }
  if (sourceKind === "INVENTORY_ITEM") {
    const original = await tx.inventoryItemDocument.findUnique({ where: { id: sourceDocumentId } });
    if (!original) return null;
    await tx.inventoryItemDocument.delete({ where: { id: sourceDocumentId } });
    return { kind: "INVENTORY_ITEM", ownerId: original.inventoryItemId, storedName: original.storedName };
  }
  return null;
}

export async function removeLegacyOriginalFile(original: LegacyOriginalFile) {
  await documentStoreFor(original.kind).remove(original.ownerId, original.storedName);
}
