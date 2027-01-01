import { createHash, randomBytes } from "crypto";
import { prisma } from "@/lib/prisma";
import { isModuleEnabled } from "@/lib/modules/enablement";
import { DOCUMENT_KIND_MODULE, type ListedDocumentKind } from "@/lib/documents/kinds";
import { LIVE_ITEM_DOCUMENT } from "@/lib/documents/itemDocumentRows";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { documentStoreFor, readItemDocument } from "@/lib/storage";
import { findDocumentAnyKind, isDocumentOwnerInTrash, type DocumentRecord } from "@/lib/commands/documents";

// #374 — share links: a URL that serves one Document without a session, for
// a browser that can't hand the file itself to the share sheet. The token is
// 32 random bytes and only its SHA-256 is stored, as for password reset
// tokens. A link works for SHARE_LINK_HOURS, until it's revoked, and only
// while its Document could be served to a signed-in member.

export const SHARE_LINK_HOURS = 24;

export function hashShareToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A Document whose file may be served: a record's, or an Item's (#380). */
export type ServableDocument = Pick<DocumentRecord, "id" | "ownerId" | "filename" | "storedName" | "mimeType" | "size"> & {
  kind: ListedDocumentKind;
};

/** The bytes of a servable Document, from its kind's store. */
export function readServableDocument(doc: ServableDocument): Promise<Buffer> {
  return doc.kind === "ITEM" ? readItemDocument(doc.ownerId, doc.storedName) : documentStoreFor(doc.kind).read(doc.ownerId, doc.storedName);
}

/**
 * The Document behind `id` if a member could open it right now: not in
 * Trash, its record not in Trash, and its kind's module on. Null otherwise,
 * so each case reads as not found. The file route and share links share it.
 *
 * Once Items are switched on (#380) an Item's Document is found by its own
 * id, and by the id it had as a Warranty's or an Inventory item's Document,
 * so a link saved or shared before the switch-over still opens the same
 * file. The old copy itself is never served: it no longer follows the
 * Item's Trash, and its Inventory module may be off.
 */
export async function findServableDocument(id: string): Promise<ServableDocument | null> {
  if (await itemsAreCanonical()) {
    const itemDocument = await findItemDocument(id);
    if (itemDocument) return itemDocument;
  }
  const doc = await findDocumentAnyKind(id);
  if (!doc || doc.deletedAt) return null;
  if (isRetiredKind(doc.kind) && (await itemsAreCanonical())) return null;
  const moduleKey = DOCUMENT_KIND_MODULE[doc.kind];
  if (moduleKey && !(await isModuleEnabled(moduleKey))) return null;
  if (await isDocumentOwnerInTrash(doc)) return null;
  return doc;
}

const isRetiredKind = (kind: string) => kind === "PRODUCT" || kind === "INVENTORY_ITEM";

// Its own id first: an id is unique across the Document tables, but the id a
// Document was staged from is only unique together with its kind.
// `live` leaves out a Document in Trash and one whose Item is in Trash.
async function findItemDocument(id: string, live: object = LIVE_ITEM_DOCUMENT): Promise<ServableDocument | null> {
  const select = { id: true, itemId: true, filename: true, storedName: true, mimeType: true, size: true } as const;
  const doc =
    (await prisma.itemDocument.findFirst({ where: { id, ...live }, select })) ??
    (await prisma.itemDocument.findFirst({
      where: { sourceDocumentId: id, sourceKind: { in: ["PRODUCT", "INVENTORY_ITEM"] }, ...live },
      select,
    }));
  if (!doc) return null;
  const { itemId, ...rest } = doc;
  return { ...rest, kind: "ITEM", ownerId: itemId };
}

/** Creates a link to a servable Document; the raw token is only ever returned here. */
export async function createShareLink(documentId: string, userId: string, now: Date = new Date()) {
  const doc = await findServableDocument(documentId);
  if (!doc) return null;
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + SHARE_LINK_HOURS * 60 * 60 * 1000);
  const link = await prisma.documentShareLink.create({
    data: { tokenHash: hashShareToken(token), documentId: doc.id, createdById: userId, expiresAt },
  });
  return { id: link.id, token, expiresAt, filename: doc.filename };
}

/**
 * The Document a share token opens and its bytes, or null when the token is
 * unknown, expired or revoked, its Document can't be served, or its file
 * can't be read: all the same not found.
 *
 * The link and Document are checked again after the file is read, and the
 * open is counted in the same conditional write, so a revoke or a move to
 * Trash that lands while the file is being read stops the download. Only a
 * response already on its way when the revoke lands still completes.
 */
export async function openShareLink(
  token: string,
  read: (doc: ServableDocument) => Promise<Buffer>,
  now: Date = new Date(),
): Promise<{ doc: ServableDocument; buffer: Buffer } | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const link = await prisma.documentShareLink.findUnique({ where: { tokenHash: hashShareToken(token) } });
  if (!link || link.revokedAt || link.expiresAt <= now) return null;
  const doc = await findServableDocument(link.documentId);
  if (!doc) return null;

  let buffer: Buffer;
  try {
    buffer = await read(doc);
  } catch {
    return null;
  }

  if (!(await isStillServable(link.documentId, doc))) return null;
  const { count } = await prisma.documentShareLink.updateMany({
    where: { id: link.id, revokedAt: null, expiresAt: { gt: now } },
    data: { openCount: { increment: 1 }, lastOpenedAt: now },
  });
  if (count !== 1) return null;
  // Trashing a Document doesn't revoke its links, so the write above can't
  // see it. Checking once more after the open is counted means a Trash that
  // lands before this point is never served; one that lands after it came
  // after the open. The open that didn't happen is taken back off the count.
  if (!(await isStillServable(link.documentId, doc))) {
    await prisma.documentShareLink.updateMany({
      where: { id: link.id, openCount: { gt: 0 } },
      data: { openCount: { decrement: 1 } },
    });
    return null;
  }
  return { doc, buffer };
}

// The link still opens the Document whose file was just read.
async function isStillServable(documentId: string, read: ServableDocument): Promise<boolean> {
  const doc = await findServableDocument(documentId);
  return doc?.id === read.id && doc.kind === read.kind;
}

/** Links that still work (or would, if their Document is live), newest first. */
export async function listActiveShareLinks(now: Date = new Date()) {
  const links = await prisma.documentShareLink.findMany({
    where: { revokedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
    include: { createdBy: { select: { name: true } } },
  });
  // A link to a Warranty's or Inventory item's Document made before the
  // switch-over (#380) is named by the Item's Document it now opens, in
  // Trash or not, as the other kinds are.
  const items = await itemsAreCanonical();
  const docs = await Promise.all(
    links.map(async (link) => (items ? await findItemDocument(link.documentId, {}) : null) ?? findDocumentAnyKind(link.documentId)),
  );
  return links.map((link, i) => ({
    id: link.id,
    filename: docs[i]?.filename ?? "Deleted document",
    createdByName: link.createdBy?.name ?? null,
    createdById: link.createdById,
    createdAt: link.createdAt,
    expiresAt: link.expiresAt,
    openCount: link.openCount,
  }));
}

/** Clears links that have expired or were revoked over a day ago; run with Trash's daily purge. */
export async function purgeStaleShareLinks(now: Date = new Date()) {
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  await prisma.documentShareLink.deleteMany({
    where: { OR: [{ expiresAt: { lte: dayAgo } }, { revokedAt: { lte: dayAgo } }] },
  });
}
