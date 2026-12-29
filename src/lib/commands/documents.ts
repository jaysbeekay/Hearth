import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { documentStoreFor } from "@/lib/storage";
import { assertModuleEnabled } from "@/lib/modules/enablement";
import {
  requireLive,
  assertParentRestored,
  RecordNotFoundError,
  RecordNotInTrashError,
  inTrashWhere,
  type PurgeOptions,
  type Trashable,
} from "@/lib/commands/shared";
import { queueDocumentExtraction } from "@/lib/documents/queueExtraction";
import { hasExtractableText, resetSearchTextStatus, type SearchTextKind } from "@/lib/documents/documentText";
import { getDocumentVersionChain } from "@/lib/documents/documentQueries";
import { DOCUMENT_KIND_MODULE, OWNED_DOCUMENT_KINDS, type OwnedDocumentKind } from "@/lib/documents/kinds";
import { ProductDocumentKind } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import { assertLegacyRecordsLive, itemsAreCanonical } from "@/lib/items/canonical";
import { syncLegacyDocument, removeStagedLegacyDocument } from "@/lib/items/syncLegacyDocument";

async function mirrorStagedDocument(kind: OwnedDocumentKind, id: string) {
  if (kind !== "PRODUCT" && kind !== "INVENTORY_ITEM") return;
  try { await syncLegacyDocument(kind, id); }
  catch (error) { console.error("[items] couldn't mirror %s Document %s", kind, id, error); }
}

// The Document command (#396, ADR 0003). Every write to a Document of any
// kind goes through here: server actions, the offline sync handler, import,
// the Inbox and Trash retention. The 8 owner tables stay separate (each
// keeps its own foreign key and cascade); this module is the one place that
// knows how to reach each of them. Callers own sign-in, role checks and
// input parsing; these own the module gate, the write, file cleanup and
// revalidation.
//
// A Document follows the Trash rules in shared.ts (#428): one can't be added
// (or a new version filed) under a record in Trash, or under one whose
// parent is in Trash, and one in Trash can't be restored while its record
// or that record's parent still is. Each of those checks runs in one
// transaction with its write, so a move to Trash can't land in between.

/** One Document row, whichever table it lives in. */
/** A permanent delete was asked for a Document that isn't in Trash. */
export class DocumentNotInTrashError extends RecordNotInTrashError {
  constructor() {
    super("Document", "Only a document in Recently deleted can be deleted permanently.");
    this.name = "DocumentNotInTrashError";
  }
}

export interface DocumentRecord {
  kind: OwnedDocumentKind;
  id: string;
  ownerId: string;
  filename: string;
  storedName: string;
  mimeType: string;
  size: number;
  sha256: string | null;
  category: string | null;
  isImportant: boolean;
  supersedesId: string | null;
  deletedAt: Date | null;
  uploadedAt: Date;
}

export interface AddDocumentInput {
  file: File;
  /** Document type (src/lib/documents/categories.ts); null for none. */
  category?: string | null;
  /** Overrides the stored display name; defaults to the file's own name. */
  filename?: string;
  /** PRODUCT only: the legacy Product document kind. Defaults to OTHER. */
  productKind?: ProductDocumentKind;
  /**
   * Text already extracted elsewhere (the Inbox), so the extraction job
   * isn't queued again. Null or omitted queues it. INVENTORY_ITEM has no
   * text column and ignores it.
   */
  extractedText?: string | null;
}

// One record a Document hangs off, and whether it's in Trash.
interface TrashLink extends Trashable {
  label: string;
}

interface OwnerInfo {
  // Pages that show this owner's Documents, revalidated after every write.
  paths: string[];
  // The owner record and the record it belongs to (if it has a Trash),
  // outermost first. While any of them is in Trash the owner's Documents
  // aren't served even though their own rows are live, nothing is added
  // under it, and none of them is restored.
  chain: TrashLink[];
}

function ownerInTrash(owner: OwnerInfo) {
  return owner.chain.some((link) => !!link.deletedAt);
}

// The global client, or a transaction's `tx` (which must then be used for
// every query inside it).
type Db = Prisma.TransactionClient;

// Each of the 8 Prisma delegates has its own generated arg/return types,
// which can't be unified without restating them all here; the same tradeoff
// documentQueries.ts makes. Only the columns every table shares are used.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Delegate = any;

interface KindConfig {
  ownerField: string;
  ownerLabel: string;
  delegate: (db: Db) => Delegate;
  loadOwner: (ownerId: string, db: Db) => Promise<OwnerInfo | null>;
  // Extra columns for a new row, and what to do once it exists.
  /** `stored` is what was saved: its type is the sniffed one when the upload's was generic. */
  createData?: (input: AddDocumentInput, stored: { mimeType: string }) => Record<string, unknown>;
  afterCreate?: (doc: DocumentRecord, input: AddDocumentInput) => Promise<void>;
}

// #398 — a kind whose text is extracted only for Search: PDFs and images
// are queued for extraction; anything else is settled at once, with no text.
// Text that came with the file (#581: an Inbox Document being filed) is
// kept and nothing is queued; each kind's `fts_*_ai` trigger carries it
// into Search.
function searchTextHooks(kind: SearchTextKind): Pick<KindConfig, "createData" | "afterCreate"> {
  return {
    createData: (input, stored) =>
      input.extractedText != null
        ? { extractedText: input.extractedText, extractionStatus: "COMPLETED" }
        : { extractionStatus: hasExtractableText(stored.mimeType) ? "PENDING" : "COMPLETED" },
    afterCreate: async (doc, input) => {
      if (input.extractedText != null || !hasExtractableText(doc.mimeType)) return;
      try {
        await queueDocumentExtraction({
          kind,
          id: doc.id,
          ownerId: doc.ownerId,
          storedName: doc.storedName,
          mimeType: doc.mimeType,
        });
      } catch (error) {
        // Nothing queued: back to "not looked at", so the backfill picks it
        // up instead of it staying PENDING for good.
        await resetSearchTextStatus(kind, doc.id).catch(() => {});
        throw error;
      }
    },
  };
}

const KINDS: Record<OwnedDocumentKind, KindConfig> = {
  CONTRACT: {
    ownerField: "contractId",
    ownerLabel: "Contract",
    delegate: (db) => db.document,
    loadOwner: async (id, db) => {
      const c = await db.contract.findUnique({ where: { id }, select: { deletedAt: true } });
      return c && { paths: [`/contracts/${id}`], chain: [{ label: "Contract", deletedAt: c.deletedAt }] };
    },
    createData: (input) =>
      input.extractedText != null
        ? { extractedText: input.extractedText, extractionStatus: "COMPLETED" }
        : { extractionStatus: "PENDING" },
    afterCreate: async (doc, input) => {
      if (input.extractedText != null) return;
      await queueDocumentExtraction({
        kind: "contract",
        id: doc.id,
        ownerId: doc.ownerId,
        storedName: doc.storedName,
        mimeType: doc.mimeType,
      });
    },
  },
  PRODUCT: {
    ownerField: "productId",
    ownerLabel: "Warranty",
    delegate: (db) => db.productDocument,
    loadOwner: async (id, db) => {
      const p = await db.product.findUnique({ where: { id }, select: { deletedAt: true } });
      return p && { paths: [`/products/${id}`], chain: [{ label: "Warranty", deletedAt: p.deletedAt }] };
    },
    // Only invoices carry meaningful text; plain product photos skip OCR.
    createData: (input) => {
      const kind = input.productKind ?? ProductDocumentKind.OTHER;
      if (input.extractedText != null) {
        return { kind, extractedText: input.extractedText, extractionStatus: "COMPLETED" };
      }
      return { kind, extractionStatus: kind === ProductDocumentKind.INVOICE ? "PENDING" : "COMPLETED" };
    },
    afterCreate: async (doc, input) => {
      if (input.extractedText != null || input.productKind !== ProductDocumentKind.INVOICE) return;
      await queueDocumentExtraction({
        kind: "product",
        id: doc.id,
        ownerId: doc.ownerId,
        storedName: doc.storedName,
        mimeType: doc.mimeType,
      });
    },
  },
  TRIP_SEGMENT: {
    ownerField: "tripSegmentId",
    ownerLabel: "Segment",
    delegate: (db) => db.tripSegmentDocument,
    loadOwner: async (id, db) => {
      const s = await db.tripSegment.findUnique({
        where: { id },
        select: { tripId: true, deletedAt: true, trip: { select: { deletedAt: true } } },
      });
      return (
        s && {
          paths: [`/travel/${s.tripId}`],
          chain: [
            { label: "Trip", deletedAt: s.trip.deletedAt },
            { label: "Segment", deletedAt: s.deletedAt },
          ],
        }
      );
    },
    ...searchTextHooks("TRIP_SEGMENT"),
  },
  RENTAL_STATEMENT: {
    ownerField: "rentalStatementId",
    ownerLabel: "Statement",
    delegate: (db) => db.rentalStatementDocument,
    loadOwner: async (id, db) => {
      const s = await db.rentalStatement.findUnique({
        where: { id },
        select: { propertyId: true, deletedAt: true, property: { select: { deletedAt: true } } },
      });
      return (
        s && {
          paths: [`/home/${s.propertyId}/rental`],
          chain: [
            { label: "Property", deletedAt: s.property.deletedAt },
            { label: "Rental statement", deletedAt: s.deletedAt },
          ],
        }
      );
    },
    ...searchTextHooks("RENTAL_STATEMENT"),
  },
  HOME_ITEM: {
    ownerField: "homeItemId",
    ownerLabel: "Maintenance record",
    delegate: (db) => db.homeItemDocument,
    loadOwner: async (id, db) => {
      const i = await db.homeItem.findUnique({
        where: { id },
        select: { propertyId: true, deletedAt: true, property: { select: { deletedAt: true } } },
      });
      return (
        i && {
          paths: [`/home/${i.propertyId}`],
          chain: [
            { label: "Property", deletedAt: i.property.deletedAt },
            { label: "Maintenance record", deletedAt: i.deletedAt },
          ],
        }
      );
    },
    ...searchTextHooks("HOME_ITEM"),
  },
  VEHICLE_ITEM: {
    ownerField: "vehicleItemId",
    ownerLabel: "Service record",
    delegate: (db) => db.vehicleItemDocument,
    loadOwner: async (id, db) => {
      const i = await db.vehicleItem.findUnique({
        where: { id },
        select: { vehicleId: true, deletedAt: true, vehicle: { select: { deletedAt: true } } },
      });
      return (
        i && {
          paths: [`/vehicles/${i.vehicleId}`],
          chain: [
            { label: "Vehicle", deletedAt: i.vehicle.deletedAt },
            { label: "Service record", deletedAt: i.deletedAt },
          ],
        }
      );
    },
    ...searchTextHooks("VEHICLE_ITEM"),
  },
  INVENTORY_ITEM: {
    ownerField: "inventoryItemId",
    ownerLabel: "Item",
    delegate: (db) => db.inventoryItemDocument,
    loadOwner: async (id, db) => {
      const i = await db.inventoryItem.findUnique({ where: { id }, select: { deletedAt: true } });
      return i && { paths: [`/inventory/${id}`], chain: [{ label: "Item", deletedAt: i.deletedAt }] };
    },
  },
  TRADE: {
    ownerField: "tradeId",
    ownerLabel: "Trade",
    delegate: (db) => db.tradeDocument,
    // Only the Trade has a Trash (#427); Portfolios and Holdings don't.
    loadOwner: async (id, db) => {
      const t = await db.trade.findUnique({
        where: { id },
        select: { holdingId: true, deletedAt: true, holding: { select: { portfolioId: true } } },
      });
      return (
        t && {
          paths: [`/wealth/portfolios/${t.holding.portfolioId}/holdings/${t.holdingId}`],
          chain: [{ label: "Trade", deletedAt: t.deletedAt }],
        }
      );
    },
    ...searchTextHooks("TRADE"),
  },
};

const ROW_SELECT_BASE = {
  id: true,
  filename: true,
  storedName: true,
  mimeType: true,
  size: true,
  sha256: true,
  category: true,
  isImportant: true,
  supersedesId: true,
  deletedAt: true,
  uploadedAt: true,
} as const;

function rowSelect(kind: OwnedDocumentKind) {
  return { ...ROW_SELECT_BASE, [KINDS[kind].ownerField]: true };
}

function toRecord(kind: OwnedDocumentKind, row: Record<string, unknown>): DocumentRecord {
  return {
    kind,
    id: row.id as string,
    ownerId: row[KINDS[kind].ownerField] as string,
    filename: row.filename as string,
    storedName: row.storedName as string,
    mimeType: row.mimeType as string,
    size: row.size as number,
    sha256: (row.sha256 as string | null) ?? null,
    category: (row.category as string | null) ?? null,
    isImportant: row.isImportant as boolean,
    supersedesId: (row.supersedesId as string | null) ?? null,
    deletedAt: (row.deletedAt as Date | null) ?? null,
    uploadedAt: row.uploadedAt as Date,
  };
}

// #380 — a Product's or Inventory item's Documents are its Item's once Items
// are switched on: writing or purging the old row would overwrite or remove
// the Item's copy.
async function assertKindLive(kind: OwnedDocumentKind) {
  if (kind === "PRODUCT" || kind === "INVENTORY_ITEM") await assertLegacyRecordsLive();
}

async function gate(kind: OwnedDocumentKind) {
  await assertKindLive(kind);
  const key = DOCUMENT_KIND_MODULE[kind];
  if (key) await assertModuleEnabled(key);
}

function revalidate(paths: string[]) {
  for (const p of paths) revalidatePath(p);
  revalidatePath("/documents");
}

async function ownerPaths(kind: OwnedDocumentKind, ownerId: string): Promise<string[]> {
  return (await KINDS[kind].loadOwner(ownerId, prisma))?.paths ?? [];
}

export interface DocumentScope {
  // When given, the Document must belong to this owner record, otherwise
  // it's reported as not found (the URL-scoped check the lists rely on).
  ownerId?: string;
}

// ── Extraction results ─────────────────────────────────────────────────────

/**
 * #679 — an OCR_DOCUMENT job for a Contract or Product Document records what
 * it found here, as every Document write is recorded (ADR 0003). A Document
 * purged since its job was queued is skipped before its file is read:
 * nothing to extract and no error to retry, as the search-text kinds do.
 * `extract` reads the Document's file (by the row's own owner and stored
 * name) and extracts its text; it's passed in so this module doesn't load
 * the extraction tools.
 */
export async function recordExtractedTextCommand(
  kind: "CONTRACT" | "PRODUCT",
  id: string,
  extract: (doc: DocumentRecord) => Promise<string | null>,
): Promise<void> {
  const doc = await findDocument(kind, id);
  if (!doc) return;
  const text = await extract(doc);
  // #380 — a job queued before Items were switched on and run after: the
  // text goes to the Item's Document. The old row is no longer written, and
  // a resync from it would undo what the household changed since.
  if (kind === "PRODUCT" && (await itemsAreCanonical())) {
    // Only while it still waits for text: a late job doesn't replace text the Document got since.
    await prisma.itemDocument.updateMany({
      where: { sourceKind: "PRODUCT", sourceDocumentId: id, extractionStatus: "PENDING" },
      data: { extractedText: text, extractionStatus: text ? "COMPLETED" : "FAILED" },
    });
    return;
  }
  const { count } = await KINDS[kind].delegate(prisma).updateMany({
    where: { id },
    data: { extractedText: text, extractionStatus: text ? "COMPLETED" : "FAILED" },
  });
  // Purged while its text was being extracted: nothing left to mirror.
  if (count === 0) return;
  // Not caught (#445 review): a failed mirror fails the job, so it is
  // retried rather than leaving the staged copy with stale text.
  if (kind === "PRODUCT") await syncLegacyDocument("PRODUCT", id);
}

/**
 * A Contract or Product Document whose extraction job used its last attempt
 * (#763) leaves PENDING, so it isn't shown as still in progress with nothing
 * queued for it. One that finished on an earlier run is left as it is.
 */
export async function giveUpExtractedTextCommand(kind: "CONTRACT" | "PRODUCT", id: string): Promise<void> {
  const pending = { extractionStatus: "PENDING" };
  const failed = { extractionStatus: "FAILED" };
  if (kind === "PRODUCT" && (await itemsAreCanonical())) {
    await prisma.itemDocument.updateMany({ where: { sourceKind: "PRODUCT", sourceDocumentId: id, ...pending }, data: failed });
    return;
  }
  const { count } = await KINDS[kind].delegate(prisma).updateMany({ where: { id, ...pending }, data: failed });
  // Only the status changes, so the staged Item copy is updated directly: a
  // full resync copies the file first, and the file may be what's missing
  // (#767 review).
  if (count > 0 && kind === "PRODUCT") {
    await prisma.itemDocument.updateMany({ where: { sourceKind: "PRODUCT", sourceDocumentId: id, ...pending }, data: failed });
  }
}

// ── Reads ───────────────────────────────────────────────────────────────────

/** A Document of a known kind, or null. No module gate: callers decide. */
export async function findDocument(
  kind: OwnedDocumentKind,
  id: string,
  db: Db = prisma,
): Promise<DocumentRecord | null> {
  const row = await KINDS[kind].delegate(db).findUnique({ where: { id }, select: rowSelect(kind) });
  return row ? toRecord(kind, row) : null;
}

/**
 * Finds a Document by id alone, whichever table it's in. Ids are cuids, so
 * at most one table can match.
 */
export async function findDocumentAnyKind(id: string): Promise<DocumentRecord | null> {
  const found = await Promise.all(OWNED_DOCUMENT_KINDS.map((kind) => findDocument(kind, id)));
  return found.find((doc): doc is DocumentRecord => doc !== null) ?? null;
}

/** Whether the record a Document is attached to (or that record's parent) is in Trash. */
export async function isDocumentOwnerInTrash(doc: DocumentRecord): Promise<boolean> {
  const owner = await KINDS[doc.kind].loadOwner(doc.ownerId, prisma);
  return !owner || ownerInTrash(owner);
}

async function requireDocument(kind: OwnedDocumentKind, id: string, scope: DocumentScope = {}, db: Db = prisma) {
  const doc = await findDocument(kind, id, db);
  if (!doc || (scope.ownerId !== undefined && doc.ownerId !== scope.ownerId)) {
    throw new RecordNotFoundError("Document");
  }
  return doc;
}

// ── Writes ──────────────────────────────────────────────────────────────────

// The owner, if it and every record above it is live; otherwise `what` not
// found. An owner in Trash, or under a parent in Trash, counts as not found.
async function requireLiveOwner(config: KindConfig, ownerId: string, db: Db, what: string): Promise<OwnerInfo> {
  const owner = await config.loadOwner(ownerId, db);
  if (!owner) throw new RecordNotFoundError(what);
  for (const link of owner.chain) requireLive(link, what);
  return owner;
}

async function insertDocument(
  kind: OwnedDocumentKind,
  ownerId: string,
  input: AddDocumentInput,
  supersedesId: string | null,
): Promise<DocumentRecord> {
  const config = KINDS[kind];
  // Checked again with the write below; this one only saves writing a file
  // that would be refused.
  await requireLiveOwner(config, ownerId, prisma, config.ownerLabel);

  // Throws UploadRejectedError for an empty, oversized or mislabelled file.
  const store = documentStoreFor(kind);
  const { storedName, size, sha256, mimeType } = await store.save(ownerId, input.file);
  let doc: DocumentRecord;
  let owner: OwnerInfo;
  try {
    // The owner check and the row in one transaction, so the owner can't go
    // to Trash in between.
    const created = await prisma.$transaction(async (tx) => {
      const liveOwner = await requireLiveOwner(config, ownerId, tx, config.ownerLabel);
      const row = await config.delegate(tx).create({
        data: {
          [config.ownerField]: ownerId,
          filename: (input.filename ?? input.file.name).slice(0, 255),
          storedName,
          mimeType,
          size,
          sha256,
          category: input.category ?? null,
          supersedesId,
          ...config.createData?.(input, { mimeType }),
        },
        select: rowSelect(kind),
      });
      return { doc: toRecord(kind, row), owner: liveOwner };
    });
    doc = created.doc;
    owner = created.owner;
  } catch (error) {
    // Keep file and row paired: no row (refused, or the create failed), so
    // no file either.
    await store.remove(ownerId, storedName);
    throw error;
  }
  // Best effort: the Document is filed either way, and a caller that fell
  // back to the Inbox on an error here would file the same file twice.
  try {
    await config.afterCreate?.(doc, input);
  } catch (error) {
    console.error(`[documents] couldn't queue text extraction for ${kind} document ${doc.id}`, error);
  }
  await mirrorStagedDocument(kind, doc.id);
  revalidate(owner.paths);
  return doc;
}

/** Saves the file under its owner and creates the Document row. */
export async function addDocumentCommand(
  kind: OwnedDocumentKind,
  ownerId: string,
  input: AddDocumentInput,
): Promise<DocumentRecord> {
  await gate(kind);
  return insertDocument(kind, ownerId, input, null);
}

/**
 * Adds a newer version of an existing Document, on the same owner. The new
 * one supersedes the chain's current head, which may not be `documentId`
 * itself if that was already replaced (supersedesId is unique per table).
 * The Document type carries over unless a new one is given.
 */
export async function supersedeDocumentCommand(
  kind: OwnedDocumentKind,
  documentId: string,
  input: AddDocumentInput,
  scope: DocumentScope = {},
): Promise<DocumentRecord> {
  await gate(kind);
  const target = await requireDocument(kind, documentId, scope);
  const chain = await getDocumentVersionChain(kind, documentId);
  const headId = chain.length > 0 ? chain[chain.length - 1].id : target.id;
  const head = headId === target.id ? target : ((await findDocument(kind, headId)) ?? target);
  return insertDocument(
    kind,
    target.ownerId,
    { ...input, category: input.category !== undefined ? input.category : head.category },
    head.id,
  );
}

/**
 * Soft delete: moves the Document to Trash. File and row stay until it's
 * purged. Already in Trash is a no-op, so a replayed delete doesn't restart
 * its 30 days.
 */
export async function deleteDocumentCommand(kind: OwnedDocumentKind, id: string, scope: DocumentScope = {}) {
  await gate(kind);
  const doc = await requireDocument(kind, id, scope);
  if (doc.deletedAt) return;
  await KINDS[kind].delegate(prisma).update({ where: { id }, data: { deletedAt: new Date() } });
  await mirrorStagedDocument(kind, id);
  revalidate(await ownerPaths(kind, doc.ownerId));
  revalidatePath("/settings/trash");
}

export async function restoreDocumentCommand(kind: OwnedDocumentKind, id: string) {
  await gate(kind);
  const config = KINDS[kind];
  const owner = await prisma.$transaction(async (tx) => {
    const doc = await requireDocument(kind, id, {}, tx);
    const found = await config.loadOwner(doc.ownerId, tx);
    // Outermost first, so the message names what to restore first.
    for (const link of found?.chain ?? []) assertParentRestored(link, link.label);
    await config.delegate(tx).update({ where: { id }, data: { deletedAt: null } });
    return found;
  });
  await mirrorStagedDocument(kind, id);
  revalidate(owner?.paths ?? []);
  revalidatePath("/settings/trash");
}

/** Only from Trash: a live Document has to be deleted to Trash first. */
export async function permanentlyDeleteDocumentCommand(kind: OwnedDocumentKind, id: string) {
  await gate(kind);
  const { ownerId } = await purgeDocument(kind, id);
  revalidate(await ownerPaths(kind, ownerId));
  revalidatePath("/settings/trash");
}

/**
 * Stars or unstars a Document (isImportant). Refused as not found while its
 * record, or that record's parent, is in Trash (#428).
 */
export async function setDocumentImportantCommand(
  kind: OwnedDocumentKind,
  id: string,
  isImportant: boolean,
  scope: DocumentScope = {},
) {
  await gate(kind);
  const config = KINDS[kind];
  const owner = await prisma.$transaction(async (tx) => {
    const doc = await requireDocument(kind, id, scope, tx);
    const liveOwner = await requireLiveOwner(config, doc.ownerId, tx, "Document");
    await config.delegate(tx).update({ where: { id }, data: { isImportant } });
    return liveOwner;
  });
  revalidate(owner.paths);
  await mirrorStagedDocument(kind, id);
}

/**
 * Sets a Document's type (#405): uploads from a record's "Add document"
 * button land untyped and the type is picked afterwards on the row. Not for
 * PRODUCT Documents, whose legacy kind is set at upload and drives the
 * Warranty's hero photo. Refused as not found while the record, or its
 * parent, is in Trash.
 */
export async function setDocumentCategoryCommand(
  kind: OwnedDocumentKind,
  id: string,
  category: string | null,
  scope: DocumentScope = {},
) {
  if (kind === "PRODUCT") throw new Error("A warranty document's type is set when it's uploaded");
  await gate(kind);
  const config = KINDS[kind];
  const owner = await prisma.$transaction(async (tx) => {
    const doc = await requireDocument(kind, id, scope, tx);
    const liveOwner = await requireLiveOwner(config, doc.ownerId, tx, "Document");
    await config.delegate(tx).update({ where: { id }, data: { category } });
    return liveOwner;
  });
  // #445 review: the staged Item copy carries the category too.
  await mirrorStagedDocument(kind, id);
  revalidate(owner.paths);
}

// The row-and-file part of a permanent delete, with no module gate and no
// revalidation. Only for Trash retention (src/lib/trash.ts), which runs from
// a page render and from the scheduler, and purges whether or not the
// module is on. The row goes first, then the file (see documentStore.ts's
// reconciliation note for why that order).
//
// Only a Document in Trash is purged, and the check is in the delete's own
// where clause (#534): a restore that lands between the caller's read (or
// Trash retention's listing) and the delete makes the delete match nothing,
// and the restored Document and its file are left alone. A missing Document
// is not found; a live one is a DocumentNotInTrashError (Trash retention
// skips both).
export async function purgeDocument(kind: OwnedDocumentKind, id: string, options: PurgeOptions = {}) {
  await assertKindLive(kind);
  const doc = await requireDocument(kind, id);
  const { count } = await KINDS[kind].delegate(prisma).deleteMany({ where: { id, ...inTrashWhere(options) } });
  if (count === 0) {
    await requireDocument(kind, id);
    throw new DocumentNotInTrashError();
  }
  return removeDocumentFile(kind, id, doc);
}

/**
 * Takes back a live Document that was only just filed, row and file, for a
 * caller undoing its own half-finished write (the Inbox's attach-as-new-
 * version, when leaving the Inbox fails). Never for anything a person might
 * have restored: that's purgeDocument.
 */
export async function discardFiledDocument(kind: OwnedDocumentKind, id: string) {
  await assertKindLive(kind);
  const doc = await requireDocument(kind, id);
  await KINDS[kind].delegate(prisma).delete({ where: { id } });
  return removeDocumentFile(kind, id, doc);
}

async function removeDocumentFile(kind: OwnedDocumentKind, id: string, doc: DocumentRecord) {
  await documentStoreFor(kind).remove(doc.ownerId, doc.storedName);
  if (kind === "PRODUCT" || kind === "INVENTORY_ITEM") {
    try { await removeStagedLegacyDocument(kind, id); }
    catch (error) { console.error("[items] couldn't remove staged %s Document %s", kind, id, error); }
  }
  return { ownerId: doc.ownerId };
}

/**
 * Removes every file of one owner record's Documents from disk. For record
 * commands permanently deleting the owner: the row delete cascades to the
 * Document rows, and this takes the files with them.
 */
export async function removeOwnerDocumentFiles(kind: OwnedDocumentKind, ownerId: string) {
  await documentStoreFor(kind).removeAll(ownerId);
}
