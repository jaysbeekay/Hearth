import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { documentStoreFor, itemDocumentStore } from "@/lib/storage";
import {
  requireLive,
  assertParentRestored,
  RecordNotFoundError,
  inTrashWhere,
  type PurgeOptions,
} from "@/lib/commands/shared";
import { DocumentNotInTrashError } from "@/lib/commands/documents";
import { queueDocumentExtraction } from "@/lib/documents/queueExtraction";
import { assertItemsCanonical } from "@/lib/items/canonical";
import { ProductDocumentKind } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

// The Item Document command (#380, ADR 0003). Once Items are switched on
// (items.canonical), every write to an Item's Document goes through here, as
// writes to the other kinds go through documents.ts. Until then each command
// refuses: the rows are still mirrored from Product and Inventory Documents.
// Callers own sign-in, role checks and input parsing. Items are always on,
// so there is no module gate (ADR 0001).
//
// The Trash rules are the Document command's (#428): nothing is added, and
// nothing is starred or retyped, under an Item in Trash, and a Document in
// Trash isn't restored while its Item still is. Each check runs in one
// transaction with its write.

// A Document added here has no legacy row behind it. The staged copies are
// keyed by (sourceKind, sourceDocumentId), so it is its own source.
const ITEM_SOURCE = "ITEM";

const ROW_SELECT = {
  id: true,
  itemId: true,
  filename: true,
  storedName: true,
  mimeType: true,
  size: true,
  sha256: true,
  kind: true,
  category: true,
  isImportant: true,
  supersedesId: true,
  deletedAt: true,
  uploadedAt: true,
} as const;

export type ItemDocumentRecord = Prisma.ItemDocumentGetPayload<{ select: typeof ROW_SELECT }>;

export interface AddItemDocumentInput {
  file: File;
  /** Document type (src/lib/documents/categories.ts); null for none. */
  category?: string | null;
  /** Overrides the stored display name; defaults to the file's own name. */
  filename?: string;
  /** Invoice, photo, manual or other. Defaults to OTHER. */
  kind?: ProductDocumentKind;
  /** Text already extracted elsewhere (the Inbox), so the extraction job isn't queued again. */
  extractedText?: string | null;
}

export interface ItemDocumentScope {
  // When given, the Document must belong to this Item, otherwise it's
  // reported as not found (the URL-scoped check the lists rely on).
  itemId?: string;
}

type Db = Prisma.TransactionClient;

function revalidate(itemId: string) {
  revalidatePath(`/items/${itemId}`);
  revalidatePath("/documents");
}

/** An Item's Document, or null. Not gated on the switch: callers decide. */
export async function findItemDocument(id: string, db: Db = prisma): Promise<ItemDocumentRecord | null> {
  return db.itemDocument.findUnique({ where: { id }, select: ROW_SELECT });
}

async function requireItemDocument(id: string, scope: ItemDocumentScope = {}, db: Db = prisma) {
  const doc = await findItemDocument(id, db);
  if (!doc || (scope.itemId !== undefined && doc.itemId !== scope.itemId)) throw new RecordNotFoundError("Document");
  return doc;
}

// The Item, if it isn't in Trash; otherwise `what` not found.
async function requireLiveItem(itemId: string, db: Db, what: string) {
  return requireLive(await db.item.findUnique({ where: { id: itemId }, select: { deletedAt: true } }), what);
}

// Only invoices carry meaningful text; plain photos skip extraction, as a
// Warranty's Documents always have.
function wantsExtraction(input: AddItemDocumentInput) {
  return input.extractedText == null && input.kind === ProductDocumentKind.INVOICE;
}

async function insertItemDocument(
  itemId: string,
  input: AddItemDocumentInput,
  supersedesId: string | null,
): Promise<ItemDocumentRecord> {
  // Checked again with the write below; this one only saves writing a file
  // that would be refused.
  await requireLiveItem(itemId, prisma, "Item");

  // Throws UploadRejectedError for an empty, oversized or mislabelled file.
  const store = itemDocumentStore();
  const { storedName, size, sha256, mimeType } = await store.save(itemId, input.file);
  const id = randomUUID();
  let doc: ItemDocumentRecord;
  try {
    // The Item check and the row in one transaction, so the Item can't go to
    // Trash in between.
    doc = await prisma.$transaction(async (tx) => {
      await requireLiveItem(itemId, tx, "Item");
      return tx.itemDocument.create({
        data: {
          id,
          itemId,
          sourceKind: ITEM_SOURCE,
          sourceDocumentId: id,
          filename: (input.filename ?? input.file.name).slice(0, 255),
          storedName,
          mimeType,
          size,
          sha256,
          kind: input.kind ?? ProductDocumentKind.OTHER,
          category: input.category ?? null,
          supersedesId,
          extractedText: input.extractedText ?? null,
          extractionStatus: wantsExtraction(input) ? "PENDING" : "COMPLETED",
        },
        select: ROW_SELECT,
      });
    });
  } catch (error) {
    // Keep file and row paired: no row, so no file either.
    await store.remove(itemId, storedName);
    throw error;
  }
  if (wantsExtraction(input)) await queueItemExtraction(doc);
  revalidate(itemId);
  return doc;
}

// Best effort: the Document is filed either way. With nothing queued it
// leaves PENDING, so it isn't shown as still being read for good.
async function queueItemExtraction(doc: ItemDocumentRecord) {
  try {
    await queueDocumentExtraction({
      kind: "item",
      id: doc.id,
      ownerId: doc.itemId,
      storedName: doc.storedName,
      mimeType: doc.mimeType,
    });
  } catch (error) {
    console.error(`[items] couldn't queue text extraction for item document ${doc.id}`, error);
    await prisma.itemDocument
      .updateMany({ where: { id: doc.id, extractionStatus: "PENDING" }, data: { extractionStatus: "FAILED" } })
      .catch(() => {});
  }
}

/** Saves the file under its Item and creates the Document row. */
export async function addItemDocumentCommand(itemId: string, input: AddItemDocumentInput): Promise<ItemDocumentRecord> {
  await assertItemsCanonical();
  return insertItemDocument(itemId, input, null);
}

// The chain `doc` is in, from `doc` to its newest version: `head` is the one
// nothing supersedes, `newestLive` the newest that isn't in Trash.
async function chainEnd(doc: ItemDocumentRecord) {
  let head = doc;
  let newestLive = doc;
  const seen = new Set([doc.id]);
  for (;;) {
    const next = await prisma.itemDocument.findUnique({ where: { supersedesId: head.id }, select: ROW_SELECT });
    if (!next || seen.has(next.id)) return { head, newestLive };
    seen.add(next.id);
    head = next;
    if (!next.deletedAt) newestLive = next;
  }
}

/**
 * Adds a newer version of an existing Document, on the same Item. A
 * Document in Trash is not found. The new one supersedes the chain's current
 * head, which may not be `documentId` itself if that was already replaced
 * (supersedesId is unique), and may be a version in Trash. The Document type
 * and kind carry over from the newest version that isn't in Trash, unless
 * new ones are given.
 */
export async function supersedeItemDocumentCommand(
  documentId: string,
  input: AddItemDocumentInput,
  scope: ItemDocumentScope = {},
): Promise<ItemDocumentRecord> {
  await assertItemsCanonical();
  const target = requireLive(await requireItemDocument(documentId, scope), "Document");
  const { head, newestLive } = await chainEnd(target);
  return insertItemDocument(
    target.itemId,
    {
      ...input,
      category: input.category !== undefined ? input.category : newestLive.category,
      kind: input.kind ?? newestLive.kind,
    },
    head.id,
  );
}

/**
 * Soft delete: moves the Document to Trash. File and row stay until it's
 * purged. Already in Trash is a no-op, so a replayed delete doesn't restart
 * its 30 days.
 */
export async function deleteItemDocumentCommand(id: string, scope: ItemDocumentScope = {}) {
  await assertItemsCanonical();
  const doc = await requireItemDocument(id, scope);
  if (doc.deletedAt) return;
  await prisma.itemDocument.updateMany({ where: { id, deletedAt: null }, data: { deletedAt: new Date() } });
  revalidate(doc.itemId);
  revalidatePath("/settings/trash");
}

export async function restoreItemDocumentCommand(id: string) {
  await assertItemsCanonical();
  const itemId = await prisma.$transaction(async (tx) => {
    const doc = await requireItemDocument(id, {}, tx);
    assertParentRestored(await tx.item.findUnique({ where: { id: doc.itemId }, select: { deletedAt: true } }), "Item");
    await tx.itemDocument.update({ where: { id }, data: { deletedAt: null } });
    return doc.itemId;
  });
  revalidate(itemId);
  revalidatePath("/settings/trash");
}

/** Only from Trash: a live Document has to be deleted to Trash first. */
export async function permanentlyDeleteItemDocumentCommand(id: string) {
  const { itemId } = await purgeItemDocument(id);
  revalidate(itemId);
  revalidatePath("/settings/trash");
}

// A write to a live Document under a live Item; either one in Trash counts
// as Document not found.
async function updateLiveItemDocument(id: string, scope: ItemDocumentScope, data: Prisma.ItemDocumentUpdateInput) {
  await assertItemsCanonical();
  const itemId = await prisma.$transaction(async (tx) => {
    const doc = requireLive(await requireItemDocument(id, scope, tx), "Document");
    await requireLiveItem(doc.itemId, tx, "Document");
    await tx.itemDocument.update({ where: { id }, data });
    return doc.itemId;
  });
  revalidate(itemId);
}

/** Stars or unstars a Document (isImportant). */
export async function setItemDocumentImportantCommand(id: string, isImportant: boolean, scope: ItemDocumentScope = {}) {
  await updateLiveItemDocument(id, scope, { isImportant });
}

/** Sets a Document's type (#405), picked on the row after upload. */
export async function setItemDocumentCategoryCommand(id: string, category: string | null, scope: ItemDocumentScope = {}) {
  await updateLiveItemDocument(id, scope, { category });
}

// The row-and-file part of a permanent delete, with no revalidation, so
// Trash retention can call it from a page render. Only a Document in Trash
// is purged, and the check is in the delete's own where clause (#534): a
// restore that lands in between makes the delete match nothing. The row goes
// first, then the file; a file left behind is swept by the document-store
// reconciliation.
export async function purgeItemDocument(id: string, options: PurgeOptions = {}) {
  await assertItemsCanonical();
  const doc = await requireItemDocument(id);
  const source = await prisma.itemDocument.findUnique({ where: { id }, select: { sourceKind: true, sourceDocumentId: true } });
  const { count } = await prisma.itemDocument.deleteMany({ where: { id, ...inTrashWhere(options) } });
  if (count === 0) {
    await requireItemDocument(id);
    throw new DocumentNotInTrashError();
  }
  await itemDocumentStore().remove(doc.itemId, doc.storedName);
  if (source) await removeLegacyOriginal(source.sourceKind, source.sourceDocumentId);
  return { itemId: doc.itemId };
}

// A Document that came from a Warranty or an Inventory item still has its
// original row and file, which nothing writes any more. A permanent delete
// takes those too, so the Document isn't left on disk or in Search. Best
// effort: the Item's copy is already gone, and a failure is logged for the
// admin rather than undoing the delete.
async function removeLegacyOriginal(sourceKind: string, sourceDocumentId: string) {
  try {
    if (sourceKind === "PRODUCT") {
      const original = await prisma.productDocument.findUnique({ where: { id: sourceDocumentId } });
      if (!original) return;
      await prisma.productDocument.delete({ where: { id: sourceDocumentId } });
      await documentStoreFor("PRODUCT").remove(original.productId, original.storedName);
    } else if (sourceKind === "INVENTORY_ITEM") {
      const original = await prisma.inventoryItemDocument.findUnique({ where: { id: sourceDocumentId } });
      if (!original) return;
      await prisma.inventoryItemDocument.delete({ where: { id: sourceDocumentId } });
      await documentStoreFor("INVENTORY_ITEM").remove(original.inventoryItemId, original.storedName);
    }
  } catch (error) {
    console.error("[items] item document deleted, but its original %s document %s couldn't be removed", sourceKind, sourceDocumentId, error);
  }
}

// ── Extraction results ─────────────────────────────────────────────────────

/**
 * An extraction job for an Item's Document records what it found here. A
 * Document purged since its job was queued is skipped before its file is
 * read. Only one still waiting for text is written, so a late or repeated
 * job doesn't replace text the Document got since.
 */
export async function recordItemExtractedTextCommand(
  id: string,
  extract: (doc: ItemDocumentRecord) => Promise<string | null>,
): Promise<void> {
  await assertItemsCanonical();
  const doc = await findItemDocument(id);
  if (!doc) return;
  const text = await extract(doc);
  await prisma.itemDocument.updateMany({
    where: { id, extractionStatus: "PENDING" },
    data: { extractedText: text, extractionStatus: text ? "COMPLETED" : "FAILED" },
  });
}

/** A Document whose extraction job used its last attempt leaves PENDING. */
export async function giveUpItemExtractedTextCommand(id: string): Promise<void> {
  await assertItemsCanonical();
  await prisma.itemDocument.updateMany({
    where: { id, extractionStatus: "PENDING" },
    data: { extractionStatus: "FAILED" },
  });
}
