import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { deleteInboxDocument, readInboxDocument, saveInboxDocument } from "@/lib/storage";
import { extractSearchableText } from "@/lib/documents/textExtraction";
import { computeInboxIntake } from "@/lib/documents/inboxIntake";
import { RecordNotFoundError } from "@/lib/commands/shared";
import type { SavedScan } from "@/lib/documents/inboxScan";
import type { InboxDocument } from "@/generated/prisma/client";
import type { InboxTargetType } from "@/generated/prisma/enums";

// The Inbox Document command (#762, ADR 0003). Every write to a Document
// still in the Inbox goes through here: the upload actions, email ingestion,
// the fallback for a failed attach, and the text extraction job. It's apart
// from the Document command because an Inbox Document has no owner record,
// module or Trash. Callers own sign-in, role checks and input parsing; these
// own the write, file cleanup and revalidation.

export interface AddInboxDocumentInput {
  file: File;
  /** Null when nobody uploaded it (email). Audit only, never authorization. */
  uploadedById: string | null;
  /** Set for a Document that arrived by email; `from` is its sender, if it had one. */
  email?: { from: string | null };
}

function revalidate() {
  revalidatePath("/documents/inbox");
  revalidatePath("/documents");
}

// Never throws. The row is already gone (or was never written) by the time
// this runs, and a caller told the write failed would undo its own half of
// it: attaching as a new version would take back the only copy left. The
// daily sweep (reconcileDocumentStore) removes a file left behind.
async function removeFile(storedName: string) {
  try {
    await deleteInboxDocument(storedName);
  } catch (error) {
    console.error("[inbox] couldn't remove a file no longer in the Inbox; the daily sweep will retry", error);
  }
}

/**
 * Saves the file, reads its text, works out its Inbox status and creates the
 * row. No revalidation: email ingestion calls this from the job runner,
 * where there's no request to revalidate for. Everything else uses
 * addInboxDocumentCommand. Throws UploadRejectedError for an empty,
 * oversized or mislabelled file.
 */
export async function fileInboxDocument({ file, uploadedById, email }: AddInboxDocumentInput): Promise<InboxDocument> {
  const { storedName, size, sha256, mimeType } = await saveInboxDocument(file);
  try {
    const extractedText = await extractSearchableText(Buffer.from(await file.arrayBuffer()), file.type);
    const { status, guessedType } = await computeInboxIntake({ extractedText, sha256 });
    return await prisma.inboxDocument.create({
      data: {
        filename: file.name.slice(0, 255),
        storedName,
        // Email keeps the type the message gave, as it always has.
        mimeType: email ? file.type : mimeType,
        size,
        extractedText,
        uploadedById,
        sha256,
        status,
        guessedType,
        ...(email && { source: "EMAIL", fromAddress: email.from }),
      },
    });
  } catch (error) {
    // No row, so no file either.
    await removeFile(storedName);
    throw error;
  }
}

/** fileInboxDocument, for a caller with a request to revalidate. */
export async function addInboxDocumentCommand(input: AddInboxDocumentInput): Promise<InboxDocument> {
  const doc = await fileInboxDocument(input);
  revalidate();
  return doc;
}

/**
 * The hash match was a coincidence (#206): puts a possible duplicate back
 * with the Documents waiting to be filed.
 */
export async function keepInboxDocumentSeparateCommand(id: string): Promise<void> {
  const doc = await prisma.inboxDocument.findUnique({ where: { id }, select: { guessedType: true } });
  const { count } = await prisma.inboxDocument.updateMany({
    where: { id },
    data: { status: doc?.guessedType ? "NEEDS_REVIEW" : "NEEDS_CLASSIFICATION" },
  });
  if (count === 0) throw new RecordNotFoundError("Document");
  revalidate();
}

/**
 * Takes a Document out of the Inbox for good, row and file, because it was
 * filed or discarded. The row goes first (see documentStore.ts). Throws only
 * while the row, and so the file, is still there or was already gone.
 */
export async function deleteInboxDocumentCommand(id: string): Promise<void> {
  const doc = await prisma.inboxDocument.findUnique({ where: { id }, select: { storedName: true } });
  const { count } = await prisma.inboxDocument.deleteMany({ where: { id } });
  if (!doc || count === 0) throw new RecordNotFoundError("Document");
  await removeFile(doc.storedName);
  revalidate();
}

/**
 * An OCR_DOCUMENT job's result. A Document that left the Inbox since the job
 * was queued is skipped, with no error to retry, as recordExtractedTextCommand
 * does. No revalidation: it runs in the job runner.
 */
export async function recordInboxExtractedTextCommand(id: string): Promise<void> {
  const doc = await prisma.inboxDocument.findUnique({ where: { id }, select: { storedName: true, mimeType: true } });
  if (!doc) return;
  const text = await extractSearchableText(await readInboxDocument(doc.storedName), doc.mimeType);
  await prisma.inboxDocument.updateMany({
    where: { id },
    // Scans saved from the old text no longer count.
    data: { extractedText: text, extractionStatus: text ? "COMPLETED" : "FAILED", scanResults: null },
  });
}

/**
 * Saves a finished scan for one type (#798). One statement, so scans of two
 * types at once both stay. Skipped if the Document left the Inbox meanwhile,
 * or its text is no longer the `textRead` by the scan. No revalidation: only
 * the extract route reads it.
 */
export async function saveInboxScanCommand(
  id: string,
  target: InboxTargetType,
  textRead: string | null,
  scan: SavedScan,
): Promise<void> {
  await prisma.$executeRaw`UPDATE "inbox_documents"
    SET "scanResults" = json_set(CASE WHEN json_valid("scanResults") THEN "scanResults" ELSE '{}' END, ${`$.${target}`}, json(${JSON.stringify(scan)}))
    WHERE "id" = ${id} AND "extractedText" IS ${textRead}`;
}

/** Its extraction job used its last attempt (#763): leaves PENDING, unless an earlier run finished. */
export async function giveUpInboxExtractedTextCommand(id: string): Promise<void> {
  await prisma.inboxDocument.updateMany({
    where: { id, extractionStatus: "PENDING" },
    data: { extractionStatus: "FAILED" },
  });
}
