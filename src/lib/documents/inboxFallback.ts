import { addInboxDocumentCommand } from "@/lib/commands/inboxDocuments";

/**
 * Last-resort save path (#203) — used when a file has already been
 * validated but couldn't be attached to the record it was meant for (a
 * storage write failure, not a rejection; rejections are still blocked
 * upfront by describeUploadRejection before the record is even created).
 * Never silently drops the upload: it lands in the Household Inbox, same
 * as any other unfiled document, instead of vanishing with no trace.
 *
 * Returns null only if the inbox save itself also fails — genuinely
 * nothing more this app can do at that point (e.g. disk full).
 */
export async function saveFileToInboxFallback(
  file: File,
  uploadedById: string | null,
): Promise<{ id: string } | null> {
  try {
    const doc = await addInboxDocumentCommand({ file, uploadedById });
    return { id: doc.id };
  } catch (error) {
    console.error("[inbox-fallback] failed to save file to inbox:", error);
    return null;
  }
}
