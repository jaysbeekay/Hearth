import { isTextExtractionUnavailableFor } from "@/lib/documents/textExtraction";
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { readInboxDocument } from "@/lib/storage";
import { extractContractFields } from "@/lib/documents/fieldExtraction";
import { extractInvoiceFields } from "@/lib/documents/invoiceFieldExtraction";
import { extractInventoryItemFields } from "@/lib/documents/inventoryItemFieldExtraction";
import { canAskAi, readSavedScan, type SavedScan } from "@/lib/documents/inboxScan";
import { saveInboxScanCommand } from "@/lib/commands/inboxDocuments";
import { getByokConfig } from "@/lib/ai/extract";
import { consumeLayeredRateLimit } from "@/lib/rateLimit";
import { readOnlyApiResponse } from "@/lib/readOnly";

// Previews auto-fill fields for a document already sitting in the inbox,
// reusing the text extracted at upload time rather than re-running OCR.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  // #400 — extraction spends OCR/AI on the household's behalf, and its
  // result can only be saved by a member who can write.
  const readOnly = readOnlyApiResponse(session);
  if (readOnly) return readOnly;

  const { id } = await params;
  const doc = await prisma.inboxDocument.findUnique({ where: { id } });
  if (!doc) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const { target, rescan } = (await request.json()) as { target?: string; rescan?: boolean };
  if (target !== "CONTRACT" && target !== "PRODUCT" && target !== "INVENTORY") {
    return NextResponse.json({ error: "Invalid target." }, { status: 400 });
  }

  const text = doc.extractedText ?? "";
  const byokUser = await getByokConfig();
  // #480 — the inbox stored its text at upload; if that came back empty because
  // this server has no pdftotext/tesseract, say so rather than "found nothing".
  const textUnavailable = !text.trim() && (await isTextExtractionUnavailableFor(doc.mimeType));
  const answer = ({ fields, source }: Pick<SavedScan, "fields" | "source">) =>
    NextResponse.json({ fields, source, textUnavailable });

  // #798 — the Inbox asks for every waiting document each time it's opened, so
  // a finished scan is reused, before the limits below, until the person asks
  // for another (`rescan`) or an AI it lacked is set up.
  const saved = readSavedScan(doc.scanResults, target);
  const outdated = saved?.aiMissing && (await canAskAi(byokUser, doc.mimeType, text));
  if (saved && !rescan && !outdated) return answer(saved);

  // Skips OCR, but field extraction can still escalate to a cloud AI call
  // (see fieldExtraction.ts's stage 3), so it bills the same as the other
  // extraction routes and needs the same cap.
  const extractionThrottle = consumeLayeredRateLimit(
    ["documentExtraction", "documentExtractionDaily"],
    session.user.id,
  );
  if (!extractionThrottle.allowed) {
    return NextResponse.json(
      { error: "Too many documents processed just now. Try again shortly." },
      { status: 429, headers: { "Retry-After": String(extractionThrottle.retryAfterSeconds) } },
    );
  }

  const buffer = await readInboxDocument(doc.storedName);
  const options = { buffer, mimeType: doc.mimeType, byokUser };

  const { fields, source, ai } =
    target === "CONTRACT"
      ? await extractContractFields(text, options)
      : target === "PRODUCT"
        ? await extractInvoiceFields(text, options)
        : await extractInventoryItemFields(text, options);
  const found = Object.fromEntries(Object.entries(fields).filter(([, value]) => typeof value === "string"));

  // Asking the AI failed: not saved, so the next scan tries again. An earlier
  // full answer is better than what the rules found alone.
  if (ai === "failed") return answer(saved && !saved.aiMissing ? saved : { fields: found, source });
  const scan = { fields: found, source, ...(ai === "notAsked" && { aiMissing: true as const }) };
  await saveInboxScanCommand(id, target, doc.extractedText, scan);
  return answer(scan);
}
