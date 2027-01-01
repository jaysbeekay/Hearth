export const DOCUMENT_CATEGORIES = [
  "POLICY",
  "INVOICE",
  "RECEIPT",
  "WARRANTY_CARD",
  "MANUAL",
  "RENTAL_AGREEMENT",
  "SERVICE_RECORD",
  "PHOTO",
  "OTHER",
] as const;

export type DocumentCategory = (typeof DOCUMENT_CATEGORIES)[number];

export const DOCUMENT_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  POLICY: "Policy",
  INVOICE: "Invoice",
  RECEIPT: "Receipt",
  WARRANTY_CARD: "Warranty card",
  MANUAL: "Manual",
  RENTAL_AGREEMENT: "Rental agreement",
  SERVICE_RECORD: "Service record",
  PHOTO: "Photo",
  OTHER: "Other",
};

export function parseDocumentCategory(value: FormDataEntryValue | null): DocumentCategory | null {
  return typeof value === "string" && DOCUMENT_CATEGORIES.includes(value as DocumentCategory)
    ? (value as DocumentCategory)
    : null;
}

const CATEGORY_LABEL_BY_KEY = new Map<string, string>(Object.entries(DOCUMENT_CATEGORY_LABELS));

/** The Document type's label, or null for none or a value that isn't a Document type. */
export function documentCategoryLabel(category: string | null | undefined): string | null {
  if (!category) return null;
  return CATEGORY_LABEL_BY_KEY.get(category) ?? null;
}

// #350 — the upload form offers one "Document type" select; a Product
// Document's legacy kind is derived from it, so a "Photo" upload still
// becomes the warranty's hero image and an invoice/receipt is OCR'd.
export function productKindFromCategory(category: DocumentCategory | null): "INVOICE" | "PHOTO" | "MANUAL" | "OTHER" {
  switch (category) {
    case "INVOICE":
    case "RECEIPT":
      return "INVOICE";
    case "PHOTO":
      return "PHOTO";
    case "MANUAL":
      return "MANUAL";
    default:
      return "OTHER";
  }
}
