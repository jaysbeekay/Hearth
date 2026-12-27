import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { itemDocumentStore } from "@/lib/storage";
import {
  requireLive,
  assertParentRestored,
  RecordNotFoundError,
  StaleEditError,
  inTrashWhere,
  type PurgeOptions,
} from "@/lib/commands/shared";
import { DocumentNotInTrashError } from "@/lib/commands/documents";
import { queueDocumentExtraction } from "@/lib/documents/queueExtraction";
import { assertItemsCanonical } from "@/lib/items/canonical";
import { deleteLegacyOriginal, removeLegacyOriginalFile } from "@/lib/items/legacyDocumentOriginals";
import { ProductDocumentKind } from "@/generated/prisma/enums";
import { Prisma } from "@/generated/prisma/client";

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

// The Document a new version is filed on, re-read with the write.
interface VersionOf {
  documentId: string;
  scope: ItemDocumentScope;
}

async function insertItemDocument(
  itemId: string,
  given: AddItemDocumentInput,
  versionOf: VersionOf | null,
): Promise<ItemDocumentRecord> {
  // Checked again with the write below; this one only saves writing a file
  // that would be refused.
  await requireLiveItem(itemId, prisma, "Item");

  // Throws UploadRejectedError for an empty, oversized or mislabelled file.
  const store = itemDocumentStore();
  const { storedName, size, sha256, mimeType } = await store.save(itemId, given.file);
  const id = randomUUID();
  let doc: ItemDocumentRecord;
  let queue: boolean;
  try {
    // The Item check, the version it replaces and the row in one
    // transaction, so neither can go to Trash, and no other version can take
    // the head's place, in between.
    ({ doc, queue } = await prisma.$transaction(async (tx) => {
      await requireLiveItem(itemId, tx, "Item");
      const chain = versionOf && (await versionChainEnd(versionOf, itemId, tx));
      const input = chain ? withCarriedOver(given, chain.newestLive) : given;
      const created = await tx.itemDocument.create({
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
          supersedesId: chain?.head.id ?? null,
          extractedText: input.extractedText ?? null,
          extractionStatus: wantsExtraction(input) ? "PENDING" : "COMPLETED",
        },
        select: ROW_SELECT,
      });
      return { doc: created, queue: wantsExtraction(input) };
    }));
  } catch (error) {
    // Keep file and row paired: no row, so no file either.
    await store.remove(itemId, storedName);
    // Another new version took the head's place first (supersedesId is unique).
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw new StaleEditError();
    throw error;
  }
  if (queue) await queueItemExtraction(doc);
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

// The chain the Document is in, from it to its newest version: `head` is the
// one nothing supersedes, `newestLive` the newest that isn't in Trash. A
// Document in Trash, or of another Item, is not found.
async function versionChainEnd({ documentId, scope }: VersionOf, itemId: string, db: Db) {
  const target = requireLive(await requireItemDocument(documentId, scope, db), "Document");
  if (target.itemId !== itemId) throw new RecordNotFoundError("Document");
  let head = target;
  let newestLive = target;
  const seen = new Set([target.id]);
  for (;;) {
    const next = await db.itemDocument.findUnique({ where: { supersedesId: head.id }, select: ROW_SELECT });
    if (!next || seen.has(next.id)) return { head, newestLive };
    seen.add(next.id);
    head = next;
    if (!next.deletedAt) newestLive = next;
  }
}

// The Document type and kind carry over unless new ones are given.
function withCarriedOver(input: AddItemDocumentInput, from: ItemDocumentRecord): AddItemDocumentInput {
  return { ...input, category: input.category !== undefined ? input.category : from.category, kind: input.kind ?? from.kind };
}

/**
 * Adds a newer version of an existing Document, on the same Item. A
 * Document in Trash is not found. The new one supersedes the chain's current
 * head, which may not be `documentId` itself if that was already replaced
 * (supersedesId is unique), and may be a version in Trash: when that one is
 * purged, the new version is linked to the one before it. The Document type
 * and kind carry over from the newest version that isn't in Trash, unless
 * new ones are given. Two new versions filed at once: the second is refused
 * as changed elsewhere.
 */
export async function supersedeItemDocumentCommand(
  documentId: string,
  input: AddItemDocumentInput,
  scope: ItemDocumentScope = {},
): Promise<ItemDocumentRecord> {
  await assertItemsCanonical();
  // Read here for the Item to save the file under; read again with the write.
  const target = requireLive(await requireItemDocument(documentId, scope), "Document");
  return insertItemDocument(target.itemId, input, { documentId, scope });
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
  const { doc, original } = await prisma.$transaction(async (tx) => {
    const found = await tx.itemDocument.findUnique({
      where: { id },
      select: { ...ROW_SELECT, sourceKind: true, sourceDocumentId: true, supersededBy: { select: { id: true } } },
    });
    if (!found) throw new RecordNotFoundError("Document");
    const { count } = await tx.itemDocument.deleteMany({ where: { id, ...inTrashWhere(options) } });
    if (count === 0) throw new DocumentNotInTrashError();
    // A newer version filed on this one follows the one before it, so the
    // history isn't cut in two (the delete has just freed that link).
    if (found.supersededBy && found.supersedesId) {
      await tx.itemDocument.update({ where: { id: found.supersededBy.id }, data: { supersedesId: found.supersedesId } });
    }
    return { doc: found, original: await deleteLegacyOriginal(found.sourceKind, found.sourceDocumentId, tx) };
  });
  await itemDocumentStore().remove(doc.itemId, doc.storedName);
  if (original) await removeLegacyOriginalFile(original);
  return { itemId: doc.itemId };
}

/**
 * Takes back a live Document that was only just filed, row and file, for a
 * caller undoing its own half-finished write (the Inbox's attach-as-new-
 * version, when leaving the Inbox fails). Never for anything a person might
 * have restored: that's purgeItemDocument.
 */
export async function discardFiledItemDocument(id: string) {
  await assertItemsCanonical();
  const doc = await prisma.$transaction(async (tx) => {
    const found = await tx.itemDocument.findUnique({
      where: { id },
      select: { ...ROW_SELECT, supersededBy: { select: { id: true } } },
    });
    if (!found) throw new RecordNotFoundError("Document");
    await tx.itemDocument.delete({ where: { id } });
    // A version filed on this one meanwhile follows the one before it, as in purgeItemDocument.
    if (found.supersededBy && found.supersedesId) {
      await tx.itemDocument.update({ where: { id: found.supersededBy.id }, data: { supersedesId: found.supersedesId } });
    }
    return found;
  });
  await itemDocumentStore().remove(doc.itemId, doc.storedName);
  revalidate(doc.itemId);
  return { itemId: doc.itemId };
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
