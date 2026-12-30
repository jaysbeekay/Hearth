"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  archiveItemCommand, unarchiveItemCommand,
  confirmItemExtractionCommand, createItemCommand, deleteItemCommand, permanentlyDeleteItemCommand, restoreItemCommand,
  updateItemCommand,
} from "@/lib/commands/items";
import { PurgeFilesPendingError, RecordNotFoundError, RecordValidationError, StaleEditError } from "@/lib/commands/shared";
import { extractionFieldsFromForm } from "@/lib/documents/extractionConfirmation";
import { logExtractionConfirmedFromForm } from "@/lib/documents/extractionAudit";
import { productReviewCorrectionsFromForm, saveExtractionReviewFieldsFromForm } from "@/lib/documents/extractionReview";
import { formDataToStringValues } from "@/lib/form-state";
import { formToItemInput } from "@/lib/formMappers";
import { itemFormPatch } from "@/lib/items/itemFormPatch";
import { ItemsNotCanonicalError, itemsAreCanonical } from "@/lib/items/canonical";
import { issueState } from "@/lib/validation/issues";
import { itemSchema, itemUncappedSchema } from "@/lib/validation/item";
import {
  addItemDocumentCommand, deleteItemDocumentCommand, permanentlyDeleteItemDocumentCommand, restoreItemDocumentCommand,
  setItemDocumentImportantCommand,
} from "@/lib/commands/itemDocuments";
import { parseDocumentCategory, productKindFromCategory } from "@/lib/documents/categories";
import { saveFileToInboxFallback } from "@/lib/documents/inboxFallback";
import { describeUploadRejection, UploadRejectedError } from "@/lib/uploadValidation";
import { ProductDocumentKind } from "@/generated/prisma/enums";
import type { ActionState } from "@/lib/actions/auth";
import { addDocumentAction } from "@/lib/actions/documents";
import { itemCutoverReadiness } from "@/lib/items/cutoverReadiness";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";

/** An upload on the Item page: to the Item itself once Items are switched on (#380), until then to the legacy record behind it. */
export async function addItemDocumentAction(itemId: string, state: ActionState, formData: FormData): Promise<ActionState> {
  // Signed in before anything is read. addDocumentAction then applies the
  // role (READONLY refused) and the owner kind's module gate.
  const session = await auth();
  if (!session?.user) return { error: "Unauthorized" };
  if (await itemsAreCanonical()) return addCanonicalItemDocument(itemId, session.user.role, formData);
  if (process.env.ITEMS_PREVIEW !== "1" || !(await itemCutoverReadiness()).ready) return { error: "Items are not ready yet." };
  const item = await prisma.item.findUnique({ where: { id: itemId }, include: { legacyInventories: true } });
  if (!item || item.deletedAt) return { error: "Item not found." };
  const source = item.legacyProductId
    ? { kind: "PRODUCT" as const, ownerId: item.legacyProductId }
    : item.legacyInventories[0]
      ? { kind: "INVENTORY_ITEM" as const, ownerId: item.legacyInventories[0].inventoryItemId }
      : null;
  if (!source) return { error: "Item has no writable source." };
  const result = await addDocumentAction(source.kind, source.ownerId, state, formData);
  if (result?.success) revalidatePath(`/items/${itemId}`);
  return result;
}

// Once Items are switched on, the upload goes to the Item itself.
async function addCanonicalItemDocument(itemId: string, role: string, formData: FormData): Promise<ActionState> {
  if (role === "READONLY") return { error: "Your account has read-only access." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file to upload." };
  const category = parseDocumentCategory(formData.get("documentCategory"));
  try {
    await addItemDocumentCommand(itemId, { file, category, kind: productKindFromCategory(category) });
  } catch (error) {
    if (error instanceof UploadRejectedError) return { error: error.message };
    return itemCommandError(error);
  }
  return { success: "Document uploaded." };
}

// ── Item records (#380) ─────────────────────────────────────────────────────
// The write actions behind the Item pages. Every one goes through the Item
// commands, which refuse until Items are switched on (items.canonical), so
// none of these can change anything before the switch-over. Items are always
// on: no module gates them (ADR 0001).

const ITEM_FORM_FIELDS = [
  "description", "manufacturer", "model", "vendor", "serialNumber", "barcode", "purchaseDate", "warrantyEndDate", "price",
  "currency", "notes", "reminderDaysBefore", "propertyId", "category", "location", "hasWarranty", "warrantyRegistered",
  "warrantyExtended", "warrantySection",
];

async function requireItemUser() {
  const session = await auth();
  if (!session?.user) throw new Error("Not signed in");
  if (session.user.role === "READONLY") throw new Error("Your account has read-only access.");
  return session.user;
}

// A command's expected refusals as the ActionState a form shows; anything else is rethrown.
function itemCommandError(error: unknown): { error: string } {
  if (error instanceof RecordNotFoundError) return { error: "Item not found." };
  if (error instanceof StaleEditError || error instanceof RecordValidationError || error instanceof ItemsNotCanonicalError) {
    return { error: error.message };
  }
  throw error;
}

// `keepsCurrency`: an edit that sent no currency keeps the Item's own, so
// its price mustn't be rounded here to the mapper's default currency.
function parseItemForm(formData: FormData, keepsCurrency = false) {
  const parsed = (keepsCurrency ? itemUncappedSchema : itemSchema).safeParse(formToItemInput(formData));
  if (parsed.success) return { data: parsed.data };
  return { invalid: { ...issueState(parsed.error), values: formDataToStringValues(formData, ITEM_FORM_FIELDS) } };
}

export async function createItem(_prevState: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireItemUser();
  const form = parseItemForm(formData);
  if (!form.data) return form.invalid;

  const invoiceFile = formData.get("invoiceFile");
  const photoFile = formData.get("photoFile");
  for (const file of [invoiceFile, photoFile]) {
    if (file instanceof File && file.size > 0) {
      const rejection = await describeUploadRejection(file);
      if (rejection) return { error: rejection, values: formDataToStringValues(formData, ITEM_FORM_FIELDS) };
    }
  }

  let item;
  try {
    item = await createItemCommand(form.data, user.id, extractionFieldsFromForm(formData));
  } catch (error) {
    return { ...itemCommandError(error), values: formDataToStringValues(formData, ITEM_FORM_FIELDS) };
  }
  await saveExtractionReviewFieldsFromForm("ITEM", item.id, user.id, formData);
  await logExtractionConfirmedFromForm("ITEM", item.id, user.id, formData);

  // The Item is saved either way. A file refused here goes to the Inbox, as
  // a Warranty's does, and the Item page says so (DocFallbackBanner).
  let docFallback: "inbox" | "failed" | null = null;
  const uploads = [
    { file: invoiceFile, kind: ProductDocumentKind.INVOICE, category: parseDocumentCategory(formData.get("documentCategory")) ?? "INVOICE" },
    { file: photoFile, kind: ProductDocumentKind.PHOTO, category: "PHOTO" },
  ];
  for (const { file, kind, category } of uploads) {
    if (!(file instanceof File) || file.size === 0) continue;
    try {
      await addItemDocumentCommand(item.id, { file, kind, category });
    } catch (error) {
      // The Item exists, so the form mustn't fail now and be sent again.
      if (!(error instanceof UploadRejectedError)) console.error("[items] couldn't file a document on item %s", item.id, error);
      const kept = await saveFileToInboxFallback(file, user.id);
      // One file that couldn't be kept anywhere outranks another that reached the Inbox.
      if (!kept) docFallback = "failed";
      else docFallback ??= "inbox";
    }
  }
  redirect(`/items/${item.id}${docFallback ? `?docFallback=${docFallback}` : ""}`);
}

export async function updateItem(itemId: string, _prevState: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireItemUser();
  const form = parseItemForm(formData, !formData.get("currency"));
  if (!form.data) return form.invalid;

  const patch = itemFormPatch(form.data, formData);
  try {
    await updateItemCommand(itemId, { ...patch, ...extractionFieldsFromForm(formData) }, user.id);
    await saveExtractionReviewFieldsFromForm("ITEM", itemId, user.id, formData);
    await logExtractionConfirmedFromForm("ITEM", itemId, user.id, formData);
  } catch (error) {
    return { ...itemCommandError(error), values: formDataToStringValues(formData, ITEM_FORM_FIELDS) };
  }
  redirect(`/items/${itemId}`);
}

/** "Confirm details" on the Item page: every scanned field is accepted as it stands. */
export async function confirmItemExtraction(itemId: string): Promise<ActionState> {
  const user = await requireItemUser();
  try {
    await confirmItemExtractionCommand(itemId, {}, user.id);
  } catch (error) {
    return itemCommandError(error);
  }
  return { success: "Details confirmed." };
}

/** Field-level review: the corrections the reviewer typed, then confirmed. */
export async function reviewItemExtraction(itemId: string, _prevState: ActionState, formData: FormData): Promise<ActionState> {
  const user = await requireItemUser();
  try {
    await confirmItemExtractionCommand(itemId, productReviewCorrectionsFromForm(formData), user.id);
  } catch (error) {
    return itemCommandError(error);
  }
  return { success: "Details confirmed." };
}

export async function deleteItem(itemId: string): Promise<ActionState> {
  await requireItemUser();
  try {
    await deleteItemCommand(itemId);
  } catch (error) {
    return itemCommandError(error);
  }
  redirect("/items");
}

// #355 — Archive / unarchive: see archiveItemCommand.
export async function archiveItem(itemId: string): Promise<ActionState> {
  const user = await requireItemUser();
  try {
    await archiveItemCommand(itemId, user.id);
  } catch (error) {
    return itemCommandError(error);
  }
  return { success: "Archived." };
}

export async function unarchiveItem(itemId: string): Promise<ActionState> {
  const user = await requireItemUser();
  try {
    await unarchiveItemCommand(itemId, user.id);
  } catch (error) {
    return itemCommandError(error);
  }
  return { success: "Restored." };
}

export async function restoreItem(itemId: string): Promise<ActionState> {
  await requireItemUser();
  try {
    await restoreItemCommand(itemId);
  } catch (error) {
    return itemCommandError(error);
  }
  return { success: "Restored." };
}

export async function permanentlyDeleteItem(itemId: string): Promise<ActionState> {
  await requireItemUser();
  try {
    await permanentlyDeleteItemCommand(itemId);
  } catch (error) {
    // The Item is gone; only its files are left for the scheduled clean-up.
    if (error instanceof PurgeFilesPendingError) return { success: "Deleted permanently. Its files will be cleaned up shortly." };
    return itemCommandError(error);
  }
  return { success: "Deleted permanently." };
}

// ── An Item's Documents, from their rows on the Item page ───────────────────
// `itemId` is the Item the list showed the Document under: a Document of
// another Item is reported as not found. That keeps a stale row from acting
// on the wrong Item; it is not an access check (records are household-wide).

function itemDocumentError(error: unknown): { error: string } {
  if (error instanceof RecordNotFoundError) return { error: `${error.message}.` };
  return itemCommandError(error);
}

/** Moves one of the Item's Documents to Trash. */
export async function deleteItemDocumentAction(documentId: string, itemId: string): Promise<ActionState> {
  await requireItemUser();
  try {
    await deleteItemDocumentCommand(documentId, { itemId });
  } catch (error) {
    return itemDocumentError(error);
  }
  return { success: "Document deleted." };
}

/** Undo for the delete above. */
export async function restoreItemDocumentAction(documentId: string): Promise<ActionState> {
  await requireItemUser();
  try {
    await restoreItemDocumentCommand(documentId);
  } catch (error) {
    return itemDocumentError(error);
  }
  return { success: "Restored." };
}

/** From Recently deleted: removes the Document and its file for good. */
export async function permanentlyDeleteItemDocumentAction(documentId: string): Promise<ActionState> {
  await requireItemUser();
  try {
    await permanentlyDeleteItemDocumentCommand(documentId);
  } catch (error) {
    return itemDocumentError(error);
  }
  return { success: "Deleted permanently." };
}

/** Stars or unstars one of the Item's Documents. */
export async function setItemDocumentImportantAction(documentId: string, itemId: string, isImportant: boolean): Promise<ActionState> {
  await requireItemUser();
  try {
    await setItemDocumentImportantCommand(documentId, isImportant === true, { itemId });
  } catch (error) {
    return itemDocumentError(error);
  }
  return { success: isImportant === true ? "Marked as important." : "Unmarked as important." };
}
