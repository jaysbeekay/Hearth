import { prisma } from "@/lib/prisma";
import { moneyInputValue } from "@/lib/utils";
import type { ContractReviewCorrections } from "@/lib/commands/contracts";
import type { ProductReviewCorrections } from "@/lib/commands/products";
import { RecordValidationError } from "@/lib/commands/shared";
import { extractionFieldsFromForm } from "@/lib/documents/extractionConfirmation";
import { BILLING_FREQUENCIES, contractSchema } from "@/lib/validation/contract";
import { productSchema } from "@/lib/validation/product";
import type { ZodType } from "zod";

// ITEM (#380): an Item's scan review, once Items are the household's
// records. Its reviewable fields are a Product's.
export type ExtractionReviewOwnerType = "CONTRACT" | "PRODUCT" | "ITEM";

interface SubmittedReviewField {
  fieldName: string;
  value?: string | null;
  source?: string | null;
  confidence?: number | null;
}

// No legitimate extraction produces anywhere near this many fields — caps
// the array before it enters a single $transaction, so a maliciously large
// submitted payload can't blow up transaction size/memory.
const MAX_REVIEW_FIELDS = 100;

function parseSubmittedReviewFields(formData: FormData): SubmittedReviewField[] {
  const raw = formData.get("extractionReviewFields");
  if (typeof raw !== "string" || !raw.trim()) return [];

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .slice(0, MAX_REVIEW_FIELDS)
      .filter((field): field is SubmittedReviewField => {
        return (
          field != null &&
          typeof field === "object" &&
          "fieldName" in field &&
          typeof field.fieldName === "string" &&
          field.fieldName.trim().length > 0
        );
      })
      .map((field) => ({
        fieldName: field.fieldName.trim().slice(0, 100),
        value: field.value == null ? null : String(field.value).slice(0, 1000),
        source: field.source == null ? "unknown" : String(field.source).slice(0, 40),
        confidence:
          typeof field.confidence === "number" && Number.isFinite(field.confidence)
            ? Math.max(0, Math.min(1, field.confidence))
            : null,
      }));
  } catch {
    return [];
  }
}

// Records which fields a scan filled in. A save that left the record for
// later review writes them as waiting. A save that confirmed the scan (see
// extractionFieldsFromForm) was the review, so it writes them as reviewed,
// along with any still waiting from an earlier scan: otherwise they would
// come back, as scanned, the next time the record is held for review (#1001).
export async function saveExtractionReviewFieldsFromForm(
  ownerType: ExtractionReviewOwnerType,
  ownerId: string,
  actorId: string,
  formData: FormData,
) {
  const { extractionPending, extractionConfirmedAt } = extractionFieldsFromForm(formData);
  // No scan this submission: the record's review state wasn't touched.
  if (extractionPending === undefined) return;
  const confirmed = !extractionPending;
  const review = confirmed
    ? { reviewedAt: extractionConfirmedAt ?? new Date(), reviewedById: actorId }
    : { reviewedAt: null, reviewedById: null };

  const fields = parseSubmittedReviewFields(formData);
  await prisma.$transaction([
    ...fields.map((field) =>
      prisma.extractionReviewField.upsert({
        where: {
          ownerType_ownerId_fieldName: {
            ownerType,
            ownerId,
            fieldName: field.fieldName,
          },
        },
        create: {
          ownerType,
          ownerId,
          contractId: ownerType === "CONTRACT" ? ownerId : null,
          productId: ownerType === "PRODUCT" ? ownerId : null,
          itemId: ownerType === "ITEM" ? ownerId : null,
          fieldName: field.fieldName,
          value: field.value,
          source: field.source ?? "unknown",
          confidence: field.confidence ?? null,
          ...review,
        },
        update: {
          value: field.value,
          source: field.source ?? "unknown",
          confidence: field.confidence ?? null,
          ...review,
        },
      }),
    ),
    ...(confirmed
      ? [prisma.extractionReviewField.updateMany({ where: { ownerType, ownerId, reviewedAt: null }, data: review })]
      : []),
  ]);
}

export interface PendingReviewField {
  fieldName: string;
  currentValue: string;
  /** The record's currency, for an amount (#920). */
  currency?: string;
  source: string;
  confidence: number | null;
}

// #331 — the only fields a field-level review can correct: matches exactly
// what InboxReviewClient/ImportClient record provenance for (see
// appendReviewFields in each). Never widen this to an arbitrary
// formData-supplied column name. The corrections built below name each
// field explicitly; this list decides which pending fields the panel shows.
const CONTRACT_REVIEWABLE_FIELDS = ["title", "provider", "cost", "billingFrequency", "startDate", "endDate"] as const;
const PRODUCT_REVIEWABLE_FIELDS = [
  "description",
  "manufacturer",
  "price",
  "purchaseDate",
  "warrantyEndDate",
  "model",
  "serialNumber",
  "vendor",
] as const;

function reviewableFieldsFor(ownerType: ExtractionReviewOwnerType): readonly string[] {
  return ownerType === "CONTRACT" ? CONTRACT_REVIEWABLE_FIELDS : PRODUCT_REVIEWABLE_FIELDS;
}

const MONEY_FIELDS = new Set(["cost", "price"]);

export function fieldToInputValue(fieldName: string, value: unknown, currency?: string | null): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  // A saved 510.10 is the float 510.1: show it with its currency's decimals.
  if (typeof value === "number" && MONEY_FIELDS.has(fieldName)) return moneyInputValue(value, currency);
  return String(value);
}

// Field-level values shown in the review panel are read from the live
// record, not the ExtractionReviewField snapshot — so a manual edit made
// via the normal Edit form between extraction and review already shows up
// pre-filled, and re-confirming never clobbers it with a stale value.
export async function getPendingExtractionReview(
  ownerType: ExtractionReviewOwnerType,
  ownerId: string,
): Promise<PendingReviewField[]> {
  const pending = await prisma.extractionReviewField.findMany({
    where: { ownerType, ownerId, reviewedAt: null },
  });
  if (pending.length === 0) return [];

  const allowed = reviewableFieldsFor(ownerType);
  const relevant = pending.filter((f) => allowed.includes(f.fieldName));
  if (relevant.length === 0) return [];

  const record = await reviewedRecord(ownerType, ownerId);
  if (!record) return [];

  // An Item without a Warranty has no end date to check or set: the review
  // would refuse any date typed for it ("Add a warranty to set its details.").
  const noWarranty = "warranty" in record && record.warranty === null;
  const shown = noWarranty ? relevant.filter((f) => f.fieldName !== "warrantyEndDate") : relevant;

  return shown.map((f) => ({
    fieldName: f.fieldName,
    currentValue: fieldToInputValue(f.fieldName, (record as Record<string, unknown>)[f.fieldName], record.currency),
    currency: MONEY_FIELDS.has(f.fieldName) ? record.currency : undefined,
    source: f.source,
    confidence: f.confidence,
  }));
}

// The live record a review's values are read from. An Item's warranty end
// date is on its Warranty.
async function reviewedRecord(ownerType: ExtractionReviewOwnerType, ownerId: string) {
  if (ownerType === "CONTRACT") return prisma.contract.findUnique({ where: { id: ownerId } });
  if (ownerType === "PRODUCT") return prisma.product.findUnique({ where: { id: ownerId } });
  const item = await prisma.item.findUnique({ where: { id: ownerId }, include: { warranty: true } });
  return item && { ...item, warrantyEndDate: item.warranty?.endDate ?? null };
}

// The review panel's submitted value for a field that's still pending, or
// undefined when it isn't pending or wasn't submitted (so it isn't written).
function submittedReviewValue(pending: ReadonlySet<string>, formData: FormData, fieldName: string): string | undefined {
  if (!pending.has(fieldName)) return undefined;
  const raw = formData.get(`reviewField:${fieldName}`);
  return typeof raw === "string" ? raw.trim() : undefined;
}


// A text field is checked by its own form-schema field, so a review is
// refused with the same message the edit form would show (too long, or a
// required one left blank) instead of being cut short or saved blank.
function reviewedText(field: ZodType, raw: string | undefined): string | null | undefined {
  if (raw === undefined) return undefined;
  const parsed = field.safeParse(raw);
  if (!parsed.success) throw new RecordValidationError(parsed.error.issues[0]?.message ?? "Invalid input");
  return typeof parsed.data === "string" ? parsed.data : null;
}

// For a required field (title, provider, description): never null, since
// its schema field refuses a blank value.
function requiredText(field: ZodType, raw: string | undefined): string | undefined {
  return reviewedText(field, raw) ?? undefined;
}

// #958 — a blank choice ("Not set") clears it; anything that isn't one of
// the frequencies is refused, not saved.
function optionalFrequency(raw: string | undefined): (typeof BILLING_FREQUENCIES)[number] | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === "") return null;
  const frequency = BILLING_FREQUENCIES.find((value) => value === raw);
  if (!frequency) throw new RecordValidationError("Choose a billing frequency from the list");
  return frequency;
}

function optionalAmount(raw: string | undefined, label: string): number | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) throw new RecordValidationError(`${label} must be a number of 0 or more`);
  return n;
}

function optionalDate(raw: string | undefined, label: string): Date | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === "") return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) throw new RecordValidationError(`${label} isn't a valid date`);
  return d;
}

// Drops the keys left undefined, so a field that wasn't reviewed isn't sent.
function definedOnly<T extends object>(patch: T): T {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) as T;
}

// The corrections submitted from the review panel for a Contract, as a
// function of the fields still pending. confirmContractExtractionCommand
// calls it with the pending fields it reads in its own transaction, so only
// fields that are still pending are written. A blank optional field clears
// it; a blank or over-long title or provider, or a value that doesn't
// parse, is refused (RecordValidationError). The plain "Confirm details"
// fallback submits no fields, so it confirms the values as they are.
export function contractReviewCorrectionsFromForm(formData: FormData) {
  return (pending: ReadonlySet<string>): ContractReviewCorrections => {
    const value = (fieldName: string) => submittedReviewValue(pending, formData, fieldName);
    const { shape } = contractSchema;
    return definedOnly<ContractReviewCorrections>({
      title: requiredText(shape.title, value("title")),
      provider: requiredText(shape.provider, value("provider")),
      cost: optionalAmount(value("cost"), "Cost"),
      billingFrequency: optionalFrequency(value("billingFrequency")),
      startDate: optionalDate(value("startDate"), "Start date"),
      endDate: optionalDate(value("endDate"), "End date"),
    });
  };
}

// As contractReviewCorrectionsFromForm, for a Product.
export function productReviewCorrectionsFromForm(formData: FormData) {
  return (pending: ReadonlySet<string>): ProductReviewCorrections => {
    const value = (fieldName: string) => submittedReviewValue(pending, formData, fieldName);
    const { shape } = productSchema;
    return definedOnly<ProductReviewCorrections>({
      description: requiredText(shape.description, value("description")),
      manufacturer: reviewedText(shape.manufacturer, value("manufacturer")),
      model: reviewedText(shape.model, value("model")),
      serialNumber: reviewedText(shape.serialNumber, value("serialNumber")),
      vendor: reviewedText(shape.vendor, value("vendor")),
      price: optionalAmount(value("price"), "Price"),
      purchaseDate: optionalDate(value("purchaseDate"), "Purchase date"),
      warrantyEndDate: optionalDate(value("warrantyEndDate"), "Warranty end date"),
    });
  };
}
