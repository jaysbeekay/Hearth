"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { contractSchema } from "@/lib/validation/contract";
import { productSchema } from "@/lib/validation/product";
import { inventoryItemSchema } from "@/lib/validation/inventory";
import { getUserPreferences } from "@/lib/userPreferences";
import { formToContractInput, formToProductInput } from "@/lib/formMappers";
import { readInboxDocument } from "@/lib/storage";
import { ProductDocumentKind } from "@/generated/prisma/enums";
import { assertModuleEnabled, isModuleEnabled } from "@/lib/modules/enablement";
import { describeUploadRejection } from "@/lib/uploadValidation";
import { MAX_UPLOAD_BYTES } from "@/lib/uploadLimits";
import { addDocumentCommand, discardFiledDocument, supersedeDocumentCommand } from "@/lib/commands/documents";
import { DOCUMENT_KIND_MODULE, type OwnedDocumentKind } from "@/lib/documents/kinds";
import { loadInboxFileTargets, type InboxFileTargetGroup } from "@/lib/documents/inboxFileTargets";
import { isSearchTextKind, type SearchTextKind } from "@/lib/documents/documentText";
import {
  addInboxDocumentCommand,
  deleteInboxDocumentCommand,
  keepInboxDocumentSeparateCommand,
} from "@/lib/commands/inboxDocuments";
import { documentCommandError } from "@/lib/documents/commandErrors";
import { createContractCommand } from "@/lib/commands/contracts";
import { createProductCommand } from "@/lib/commands/products";
import { createInventoryItemCommand } from "@/lib/commands/inventory";
import { addItemDocumentCommand, discardFiledItemDocument, supersedeItemDocumentCommand } from "@/lib/commands/itemDocuments";
import { createItemCommand } from "@/lib/commands/items";
import { ItemsNotCanonicalError, itemsAreCanonical } from "@/lib/items/canonical";
import { itemSchema, type ItemInput } from "@/lib/validation/item";
import { RecordNotFoundError, RecordValidationError, StaleEditError } from "@/lib/commands/shared";
import { extractionFieldsFromForm } from "@/lib/documents/extractionConfirmation";
import { logExtractionConfirmedFromForm } from "@/lib/documents/extractionAudit";
import { saveExtractionReviewFieldsFromForm } from "@/lib/documents/extractionReview";
import { parseDocumentCategory, productKindFromCategory, type DocumentCategory } from "@/lib/documents/categories";
import { issueState } from "@/lib/validation/issues";

function formToInventoryItemInput(formData: FormData) {
  return {
    label: formData.get("label"),
    category: formData.get("category") || "OTHER",
    brand: formData.get("brand"),
    purchasePrice: formData.get("purchasePrice"),
    currency: formData.get("currency"),
  };
}

export interface ImportResult {
  success?: string;
  error?: string;
  id?: string;
  href?: string;
}

async function requireUser() {
  const session = await auth();
  if (!session?.user) throw new Error("Not signed in");
  if (session.user.role === "READONLY") throw new Error("Your account has read-only access.");
  return session.user;
}


// #817 — the mappers and schemas fall back to AUD, which is right for nobody
// else: a save that names no currency gets the member's own.
async function fillCurrency(formData: FormData) {
  if (!formData.get("currency")) formData.set("currency", (await getUserPreferences()).preferredCurrency);
}

// Bulk-import variants of createContract/createProduct: same validation and
// document-attach logic, but return a result instead of redirect()-ing, so
// the import review queue can save many rows without navigating away.

export async function importContract(formData: FormData): Promise<ImportResult> {
  const user = await requireUser();
  await fillCurrency(formData);

  const parsed = contractSchema.safeParse(formToContractInput(formData));
  if (!parsed.success) return { ...issueState(parsed.error) };

  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    const rejection = await describeUploadRejection(file);
    if (rejection) return { error: rejection };
  }

  let contract;
  try {
    contract = await createContractCommand(parsed.data, user.id, extractionFieldsFromForm(formData));
  } catch (error) {
    // A link to a Property or Vehicle that's missing or in Trash (#447).
    if (error instanceof RecordValidationError) return { error: error.message };
    throw error;
  }
  await saveExtractionReviewFieldsFromForm("CONTRACT", contract.id, user.id, formData);
  await logExtractionConfirmedFromForm("CONTRACT", contract.id, user.id, formData);

  if (file instanceof File && file.size > 0) {
    await addDocumentCommand("CONTRACT", contract.id, {
      file,
      category: parseDocumentCategory(formData.get("documentCategory")) ?? "POLICY",
    });
  }

  return { success: "Saved", id: contract.id, href: `/contracts/${contract.id}` };
}

// #380: once Items are switched on, a Warranty or an Inventory item saved
// from an upload or the Inbox is an Item (the old commands refuse), with the
// file as its Document. The same form fields are read; a Warranty form makes
// an Item with a Warranty, an Inventory form one without.
async function importItem(
  userId: string,
  formData: FormData,
  parsed: { success: true; data: ItemInput } | { success: false; error: Parameters<typeof issueState>[0] },
  document: { kind?: ProductDocumentKind; category: DocumentCategory; inboxText?: string | null },
): Promise<ImportResult> {
  if (!parsed.success) return { ...issueState(parsed.error) };

  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    const rejection = await describeUploadRejection(file);
    if (rejection) return { error: rejection };
  }

  let item;
  try {
    item = await createItemCommand(parsed.data, userId, extractionFieldsFromForm(formData));
  } catch (error) {
    // A link to a Property that's missing or in Trash.
    if (error instanceof RecordValidationError) return { error: error.message };
    throw error;
  }
  await saveExtractionReviewFieldsFromForm("ITEM", item.id, userId, formData);
  await logExtractionConfirmedFromForm("ITEM", item.id, userId, formData);

  if (file instanceof File && file.size > 0) {
    const category = parseDocumentCategory(formData.get("documentCategory")) ?? document.category;
    await addItemDocumentCommand(item.id, {
      file,
      // As on the Item's page: a receipt is read for Search like an invoice.
      kind: document.kind ?? productKindFromCategory(category),
      category,
      // Text the Inbox already read goes with the file, so it isn't read again.
      extractedText: document.inboxText || undefined,
    });
  }

  return { success: "Saved", id: item.id, href: `/items/${item.id}` };
}

export async function importProduct(formData: FormData): Promise<ImportResult> {
  return saveWarranty(formData);
}

// `inboxText` is what the Inbox already read from the file being filed. Not
// an argument of the action itself, which a client could then set.
async function saveWarranty(formData: FormData, inboxText?: string | null): Promise<ImportResult> {
  const user = await requireUser();
  await fillCurrency(formData);

  if (await itemsAreCanonical()) {
    const parsed = itemSchema.safeParse({ ...formToProductInput(formData), hasWarranty: true });
    return importItem(user.id, formData, parsed, { kind: ProductDocumentKind.INVOICE, category: "INVOICE", inboxText });
  }

  const parsed = productSchema.safeParse(formToProductInput(formData));
  if (!parsed.success) return { ...issueState(parsed.error) };

  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    const rejection = await describeUploadRejection(file);
    if (rejection) return { error: rejection };
  }

  let product;
  try {
    product = await createProductCommand(parsed.data, user.id, extractionFieldsFromForm(formData));
  } catch (error) {
    // A link to a Property or Vehicle that's missing or in Trash (#447).
    if (error instanceof RecordValidationError) return { error: error.message };
    throw error;
  }
  await saveExtractionReviewFieldsFromForm("PRODUCT", product.id, user.id, formData);
  await logExtractionConfirmedFromForm("PRODUCT", product.id, user.id, formData);

  if (file instanceof File && file.size > 0) {
    await addDocumentCommand("PRODUCT", product.id, {
      file,
      productKind: ProductDocumentKind.INVOICE,
      category: parseDocumentCategory(formData.get("documentCategory")) ?? "INVOICE",
    });
  }

  return { success: "Saved", id: product.id, href: `/products/${product.id}` };
}

export async function importInventoryItem(formData: FormData): Promise<ImportResult> {
  return saveInventoryItem(formData);
}

async function saveInventoryItem(formData: FormData, inboxText?: string | null): Promise<ImportResult> {
  const user = await requireUser();
  if (await itemsAreCanonical()) {
    // Items are always on, so the Inventory module doesn't gate this.
    await fillCurrency(formData);
    const input = formToInventoryItemInput(formData);
    const parsed = itemSchema.safeParse({
      description: input.label,
      category: input.category,
      manufacturer: input.brand,
      price: input.purchasePrice,
      currency: input.currency,
      hasWarranty: false,
    });
    return importItem(user.id, formData, parsed, { category: "RECEIPT", inboxText });
  }
  if (!(await isModuleEnabled("INVENTORY"))) return { error: "Inventory module is disabled." };
  await fillCurrency(formData);

  const parsed = inventoryItemSchema.safeParse(formToInventoryItemInput(formData));
  if (!parsed.success) return { ...issueState(parsed.error) };

  const file = formData.get("file");
  if (file instanceof File && file.size > 0) {
    const rejection = await describeUploadRejection(file);
    if (rejection) return { error: rejection };
  }

  let item;
  try {
    item = await createInventoryItemCommand(parsed.data, user.id);
  } catch (error) {
    // A link to a warranty that's missing or in Trash (#471).
    if (error instanceof RecordValidationError) return { error: error.message };
    throw error;
  }

  if (file instanceof File && file.size > 0) {
    await addDocumentCommand("INVENTORY_ITEM", item.id, {
      file,
      category: parseDocumentCategory(formData.get("documentCategory")) ?? "RECEIPT",
    });
  }

  revalidatePath("/inventory");
  revalidatePath("/dashboard");
  return { success: "Saved", id: item.id, href: `/inventory/${item.id}` };
}

// The "Save to review later" path: save the file with no destination chosen.
// Classify or discard it later from the Inbox.
export async function saveToInbox(formData: FormData): Promise<ImportResult> {
  const user = await requireUser();

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file to upload." };
  const rejection = await describeUploadRejection(file);
  if (rejection) return { error: rejection };

  const doc = await addInboxDocumentCommand({ file, uploadedById: user.id });
  return { success: "Saved to inbox.", id: doc.id, href: "/documents/inbox" };
}

// #1112 — the phone app uploading a file another app sent it. It tries again
// until it has an answer, so the two answers that would otherwise repeat for
// good are given here: a read-only account is told so instead of thrown at,
// and a file this member already has waiting in the Inbox (an upload whose
// answer was lost) counts as saved rather than being added twice.
export async function saveSharedFileToInbox(formData: FormData): Promise<ImportResult> {
  const session = await auth();
  if (!session?.user) throw new Error("Not signed in");
  if (session.user.role === "READONLY") return { error: "Your account has read-only access." };

  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0 || file.size > MAX_UPLOAD_BYTES) return saveToInbox(formData);

  // The phone can send the file again while the first upload is still being
  // read for its text, before there is a row to find: that one joins the first.
  const sha256 = createHash("sha256").update(Buffer.from(await file.arrayBuffer())).digest("hex");
  const key = `${session.user.id}:${sha256}`;
  const underway = sharedUploadsUnderway.get(key);
  if (underway) return underway;
  const upload = saveSharedFileOnce(formData, sha256, session.user.id).finally(() => sharedUploadsUnderway.delete(key));
  sharedUploadsUnderway.set(key, upload);
  return upload;
}

const sharedUploadsUnderway = new Map<string, Promise<ImportResult>>();

async function saveSharedFileOnce(formData: FormData, sha256: string, userId: string): Promise<ImportResult> {
  const waiting = await prisma.inboxDocument.findFirst({
    where: { sha256, uploadedById: userId, source: "WEB" },
    select: { id: true },
  });
  if (waiting) return { success: "Saved to inbox.", id: waiting.id, href: "/documents/inbox" };
  return saveToInbox(formData);
}

// Files an inbox document as a Contract/Product/Inventory item using the
// same import* actions above, then removes it from the inbox on success.
export async function classifyInboxDocument(
  inboxId: string,
  targetType: "CONTRACT" | "PRODUCT" | "INVENTORY",
  fields: FormData,
): Promise<ImportResult> {
  await requireUser();

  const doc = await prisma.inboxDocument.findUnique({ where: { id: inboxId } });
  if (!doc) return { error: "Document not found." };

  const buffer = await readInboxDocument(doc.storedName);
  fields.set("file", new File([buffer], doc.filename, { type: doc.mimeType }));

  const result =
    targetType === "CONTRACT"
      ? await importContract(fields)
      : targetType === "PRODUCT"
        ? await saveWarranty(fields, doc.extractedText)
        : await saveInventoryItem(fields, doc.extractedText);

  if (!result.error) {
    try {
      await deleteInboxDocumentCommand(inboxId);
    } catch (error) {
      // Someone else took it out of the Inbox meanwhile. It's filed either
      // way, so this isn't a failed save.
      if (!(error instanceof RecordNotFoundError)) throw error;
    }
  }

  return result;
}

export async function discardInboxDocument(inboxId: string): Promise<ImportResult> {
  await requireUser();

  try {
    await deleteInboxDocumentCommand(inboxId);
  } catch (error) {
    return documentCommandError(error);
  }
  return { success: "Discarded." };
}

// Downgrades a POSSIBLE_DUPLICATE row back into the normal classify flow
// (#206) — used when the user confirms the hash match was a coincidence
// rather than a genuine re-upload.
export async function keepInboxDocumentSeparate(inboxId: string): Promise<ImportResult> {
  await requireUser();

  try {
    await keepInboxDocumentSeparateCommand(inboxId);
  } catch (error) {
    return documentCommandError(error);
  }
  return { success: "Kept as a separate document." };
}

// Files an inbox document as a new version of an already-filed document
// (#206), instead of a separate record — used from the duplicate-review UI
// once the user confirms this really is a re-upload. Scoped to the three
// types the inbox can natively file into (matches classifyInboxDocument's
// boundary); a duplicate match in another domain is shown as informational
// only, since inbox filing doesn't reach those domains today.
// "ITEM" is an Item's Document, which a duplicate matches once Items are
// switched on (#380); its commands refuse before that.
const VERSIONABLE_INBOX_KINDS: readonly string[] = ["CONTRACT", "PRODUCT", "INVENTORY_ITEM", "ITEM"];

export async function attachInboxDocumentAsVersion(
  inboxId: string,
  targetKind: "CONTRACT" | "PRODUCT" | "INVENTORY_ITEM" | "ITEM",
  targetOwnerId: string,
  targetDocId: string,
): Promise<ImportResult> {
  await requireUser();
  // Bound arguments come back from the client, so each is checked.
  if (!VERSIONABLE_INBOX_KINDS.includes(targetKind)) return { error: "Document not found." };
  if ([inboxId, targetOwnerId, targetDocId].some((id) => typeof id !== "string")) return { error: "Document not found." };

  const doc = await prisma.inboxDocument.findUnique({ where: { id: inboxId } });
  if (!doc) return { error: "Document not found." };

  const buffer = await readInboxDocument(doc.storedName);
  const file = new File([new Uint8Array(buffer)], doc.filename, { type: doc.mimeType });

  // The command points the new version at the chain's current head, which
  // may not be targetDocId itself: the hash match could have landed on an
  // already-superseded version.
  const input = { file, filename: doc.filename, extractedText: doc.extractedText };
  let filed;
  try {
    filed =
      targetKind === "ITEM"
        ? await supersedeItemDocumentCommand(targetDocId, input, { itemId: targetOwnerId })
        : await supersedeDocumentCommand(targetKind, targetDocId, input, { ownerId: targetOwnerId });
  } catch (error) {
    // Two new versions filed on the same Document at once, or Items not switched on.
    if (error instanceof StaleEditError || error instanceof ItemsNotCanonicalError) return { error: error.message };
    return documentCommandError(error);
  }

  const left = await leaveInboxOrTakeBack(inboxId, targetKind, filed.id);
  if (left) return left;

  return { success: "Attached as a new version." };
}

// Leaving the Inbox is the second half of filing. If it fails, the Document
// just filed is taken back out, so the file isn't left filed twice. Returns
// the error to show, or nothing once it has left.
async function leaveInboxOrTakeBack(inboxId: string, filedKind: OwnedDocumentKind | "ITEM", filedId: string) {
  try {
    await deleteInboxDocumentCommand(inboxId);
  } catch (error) {
    try {
      if (filedKind === "ITEM") await discardFiledItemDocument(filedId);
      else await discardFiledDocument(filedKind, filedId);
    } catch (rollbackError) {
      // Keep the Inbox failure as the cause, so the log shows why filing
      // stopped and not only that the rollback failed too.
      throw new Error("Couldn't take back a filed document after leaving the Inbox failed.", {
        cause: new AggregateError([error, rollbackError]),
      });
    }
    // Discarded or filed by someone else meanwhile: said, not thrown.
    return documentCommandError(error);
  }
}

/**
 * Files an Inbox Document onto a Service record, Maintenance record, Trip
 * segment, Rental statement or Trade that already exists (#581): the kinds
 * whose text is kept for Search. Nothing is created here. Text the Inbox already read goes with it, so it's searchable at once and
 * isn't extracted again; without text it's queued as an upload is. The
 * Document command refuses a disabled module and a record that's missing or
 * in Trash.
 */
export async function fileInboxDocumentOntoRecord(
  inboxId: string,
  targetKind: SearchTextKind,
  targetOwnerId: string,
): Promise<ImportResult> {
  await requireUser();
  // Bound arguments come back from the client, so each is checked.
  if (typeof inboxId !== "string") return { error: "Document not found." };
  if (!isSearchTextKind(targetKind) || typeof targetOwnerId !== "string") return { error: "Record not found." };

  const doc = await prisma.inboxDocument.findUnique({ where: { id: inboxId } });
  if (!doc) return { error: "Document not found." };

  const buffer = await readInboxDocument(doc.storedName);
  const file = new File([new Uint8Array(buffer)], doc.filename, { type: doc.mimeType });

  let filed;
  try {
    filed = await addDocumentCommand(targetKind, targetOwnerId, {
      file,
      filename: doc.filename,
      extractedText: doc.extractedText || null,
    });
  } catch (error) {
    return documentCommandError(error);
  }

  const left = await leaveInboxOrTakeBack(inboxId, targetKind, filed.id);
  if (left) return left;

  return { success: "Filed.", id: filed.id };
}

/**
 * The existing records of one kind an Inbox Document can be filed onto, for
 * the Inbox's picker (#581). Refused for a disabled module, as filing is.
 */
export async function listInboxFileTargets(
  kind: SearchTextKind,
): Promise<{ groups?: InboxFileTargetGroup[]; error?: string }> {
  await requireUser();
  if (!isSearchTextKind(kind)) return { error: "Record not found." };
  const moduleKey = DOCUMENT_KIND_MODULE[kind];
  try {
    if (moduleKey) await assertModuleEnabled(moduleKey);
  } catch (error) {
    return documentCommandError(error);
  }
  const { dateFormat } = await getUserPreferences();
  return { groups: await loadInboxFileTargets(kind, dateFormat) };
}
