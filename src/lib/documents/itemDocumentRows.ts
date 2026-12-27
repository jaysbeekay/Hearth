import { prisma } from "@/lib/prisma";
import { documentTypeLabel } from "@/lib/documents/documentList";
import { listedDocumentHref } from "@/lib/documents/kinds";

// #380: once Items are switched on, the Documents of Warranties and Inventory
// items are read from the Items they moved to, not from the old tables.
// Live means the same as for every other kind (liveDocuments.ts): neither
// the Document nor its Item is in Trash.
export const LIVE_ITEM_DOCUMENT = { deletedAt: null, item: { deletedAt: null } } as const;

/** The name the Documents page files an Item's Documents under. */
export const ITEM_DOCUMENTS_TYPE = "Items";

export function countLiveItemDocuments(uploadedSince?: Date): Promise<number> {
  return prisma.itemDocument.count({
    where: uploadedSince ? { ...LIVE_ITEM_DOCUMENT, uploadedAt: { gte: uploadedSince } } : LIVE_ITEM_DOCUMENT,
  });
}

/** One page of Item Documents, newest first, as rows for the Documents page. */
export async function liveItemDocumentRows(skip: number, take: number) {
  const rows = await prisma.itemDocument.findMany({
    skip,
    take,
    where: LIVE_ITEM_DOCUMENT,
    orderBy: { uploadedAt: "desc" },
    select: {
      id: true,
      filename: true,
      size: true,
      uploadedAt: true,
      mimeType: true,
      category: true,
      kind: true,
      item: { select: { id: true, description: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    filename: r.filename,
    size: r.size,
    uploadedAt: r.uploadedAt,
    mimeType: r.mimeType,
    category: r.category,
    type: ITEM_DOCUMENTS_TYPE,
    parentTitle: r.item.description,
    typeLabel: documentTypeLabel(r, r.kind),
    ownerName: r.item.description,
    parentHref: `/items/${r.item.id}`,
    downloadHref: listedDocumentHref("ITEM", r.id),
  }));
}
