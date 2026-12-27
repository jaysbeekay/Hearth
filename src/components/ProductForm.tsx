"use client";

import { moneyInputValue } from "@/lib/utils";
import {
  ExtractionReviewNote,
  SaveForLaterButton,
  autoFilledFields,
  type AutoFilledField,
} from "@/components/ExtractionReviewNote";
import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ScanBarcode, Upload } from "lucide-react";
import type { ProductModel } from "@/generated/prisma/models";
import type { ActionState } from "@/lib/actions/products";
import { SubmitButton } from "@/components/SubmitButton";
import { FormActions } from "@/components/FormActions";
import { ReminderThresholdsField, hasOwnThresholds } from "@/components/ReminderThresholdsField";
import { FormMessage } from "@/components/FormMessage";
import { BarcodeScanner } from "@/components/BarcodeScanner";
import { CurrencySelect } from "@/components/CurrencySelect";
import { FileDropZone } from "@/components/FileDropZone";
import {
  makeOfflineAwareAction,
  getOperationById,
  updateOperationFormValues,
  serializeFormData,
  type QueuedOperation,
} from "@/lib/offlineQueue";
import { Field } from "@/components/FormField";
import { FormSection, hasAnyValue } from "@/components/FormSection";
import { SelectWrapper, inputClass, textareaClass, selectClass } from "@/components/SelectWrapper";
import { INVENTORY_ITEM_CATEGORIES, INVENTORY_ITEM_CATEGORY_LABELS } from "@/lib/validation/inventory";
import { EndDateNote } from "@/components/EndDateNote";
import { LinkedToField } from "@/components/LinkedToField";
import { applyIfEmpty, applyScannedCurrency, extractionMessage } from "@/lib/autoFillHighlight";
import { countScannedFields } from "@/lib/documents/scannedCurrency";
import { DateInput } from "@/components/DateInput";
import { WarrantyLengthOffer } from "@/components/WarrantyLengthOffer";
import { bannerClass, buttonClass, disabledClass } from "@/lib/ui";
import { Card } from "@/components/ui/Card";
import { AmountInput } from "@/components/AmountInput";

function toDateInputValue(date: Date | null | undefined) {
  if (!date) return "";
  return new Date(date).toISOString().slice(0, 10);
}

type ExtractedFields = Partial<
  Record<
    | "description"
    | "manufacturer"
    | "model"
    | "vendor"
    | "serialNumber"
    | "purchaseDate"
    | "price"
    | "warrantyEndDate"
    | "warrantyMonths"
    | "currency",
    string
  >
>;

const CATEGORY_LABEL = new Map(Object.entries(INVENTORY_ITEM_CATEGORY_LABELS));

/** The record's fields the form starts from: a Warranty's, which an Item also has (#380). */
export type ProductFormRecord = Pick<
  ProductModel,
  | "id" | "description" | "manufacturer" | "model" | "vendor" | "serialNumber" | "barcode" | "purchaseDate" | "warrantyEndDate"
  | "price" | "currency" | "notes" | "reminderDaysBefore" | "propertyId" | "updatedAt"
>;

/** What an Item has that a Warranty doesn't (#380). */
export interface ItemFormFields {
  category: string | null;
  location: string | null;
  hasWarranty: boolean;
  warrantyRegistered: boolean;
  warrantyExtended: boolean;
}

export function ProductForm({
  action,
  cancelHref,
  defaultReminderDays,
  product,
  item,
  defaultCurrency,
  properties = [],
  homeEnabled = false,
  barcodeLookupEnabled = false,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  /** Where Cancel goes: the same place as the page's BackLink. */
  cancelHref: string;
  /** #360 — the household's default Reminder thresholds, for the presets. */
  defaultReminderDays: string;
  product?: ProductFormRecord;
  /**
   * #380 — set on the Item pages: the form then also has a category, a
   * location and a Warranty section that can be switched off, and saves an
   * Item instead of a Warranty.
   */
  item?: ItemFormFields;
  defaultCurrency?: string;
  properties?: { id: string; label: string }[];
  homeEnabled?: boolean;
  /** #349 — only offer "Look up barcode" when the server can do it. */
  barcodeLookupEnabled?: boolean;
}) {
  const offlineAwareAction = makeOfflineAwareAction(
    action,
    () => ({
      label: product ? `Update warranty: ${product.description}` : "Add warranty",
      entity: "product",
      operation: product ? "update" : "create",
      entityId: product?.id,
      baseUpdatedAt: product?.updatedAt?.toISOString(),
    }),
    { success: "Saved offline. It will sync when you reconnect." },
  );

  // Items can't be saved offline yet: nothing replays a queued Item write.
  // The form says so and keeps what was typed.
  const itemAction = async (prev: ActionState, formData: FormData): Promise<ActionState> => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      return { error: "You're offline. Items can't be saved until you reconnect.", values: serializeFormData(formData).values };
    }
    return action(prev, formData);
  };
  const [state, formAction] = useActionState<ActionState, FormData>(item ? itemAction : offlineAwareAction, null);
  const [scanning, setScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupMessage, setLookupMessage] = useState<string | null>(null);
  // #200: same pattern as ContractForm — see extractionFieldsFromForm in
  // src/lib/actions/products.ts. Both invoice scan and barcode lookup can
  // populate critical fields, so both count as "extraction used".
  const [extractionUsed, setExtractionUsed] = useState(false);
  // #359 — the fields the scan filled in, named above Save.
  const [autoFilled, setAutoFilled] = useState<AutoFilledField[]>([]);

  const router = useRouter();
  // No Item write is ever queued, so a pending entry in the address is another record's.
  const queuedOpId = useSearchParams().get("pendingOpId");
  const pendingOpId = item ? null : queuedOpId;
  const [pendingOp, setPendingOp] = useState<QueuedOperation | null | undefined>(
    pendingOpId ? undefined : null,
  );
  useEffect(() => {
    if (!pendingOpId) return;
    getOperationById(pendingOpId).then((op) => setPendingOp(op ?? null));
  }, [pendingOpId]);
  const effectiveValues = state?.values ?? pendingOp?.formValues;
  const noun = item ? "item" : "warranty";

  // #380 — a Warranty always has its fields; an Item only while the box is ticked.
  const [warrantyTicked, setWarrantyTicked] = useState<boolean>();
  const hasWarranty = !item || (warrantyTicked ?? (state?.values ? state.values.hasWarranty === "on" : item.hasWarranty));

  async function handlePendingSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!pendingOp) return;
    const { values } = serializeFormData(new FormData(e.currentTarget));
    await updateOperationFormValues(pendingOp.id, values);
    router.push("/products");
  }

  const descriptionRef = useRef<HTMLInputElement>(null);
  const manufacturerRef = useRef<HTMLInputElement>(null);
  const modelRef = useRef<HTMLInputElement>(null);
  const vendorRef = useRef<HTMLInputElement>(null);
  const serialNumberRef = useRef<HTMLInputElement>(null);
  const barcodeRef = useRef<HTMLInputElement>(null);
  const purchaseDateRef = useRef<HTMLInputElement>(null);
  const warrantyEndDateRef = useRef<HTMLInputElement>(null);
  const priceRef = useRef<HTMLInputElement>(null);

  // #788 — a scanned warranty length, and the dates it's offered against.
  const [warrantyMonths, setWarrantyMonths] = useState<string>();
  const [dates, setDates] = useState<{ purchase: string; end: string }>();
  function readDates() {
    setDates({ purchase: purchaseDateRef.current?.value ?? "", end: warrantyEndDateRef.current?.value ?? "" });
  }

  // #789 — before anything is typed, the value the field starts with.
  const endDate = dates?.end ?? effectiveValues?.warrantyEndDate ?? toDateInputValue(product?.warrantyEndDate);
  const purchaseDate = dates?.purchase ?? effectiveValues?.purchaseDate ?? toDateInputValue(product?.purchaseDate);

  function applyExtractedFields(fields: ExtractedFields) {
    applyIfEmpty(descriptionRef.current, fields.description);
    applyIfEmpty(manufacturerRef.current, fields.manufacturer);
    applyIfEmpty(modelRef.current, fields.model);
    applyIfEmpty(vendorRef.current, fields.vendor);
    applyIfEmpty(serialNumberRef.current, fields.serialNumber);
    applyIfEmpty(purchaseDateRef.current, fields.purchaseDate);
    applyIfEmpty(warrantyEndDateRef.current, fields.warrantyEndDate);
    applyScannedCurrency([priceRef.current], fields.currency, defaultCurrency);
    applyIfEmpty(priceRef.current, fields.price);
    if (item && (fields.warrantyEndDate || fields.warrantyMonths)) setWarrantyTicked(true);
    // A scan that found no length keeps one already typed.
    if (fields.warrantyMonths) setWarrantyMonths(fields.warrantyMonths);
    readDates();
  }

  async function handleFileChange(file: File | null) {
    if (!file) return;

    setScanning(true);
    setScanMessage(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/products/extract", { method: "POST", body });
      if (!res.ok) throw new Error("Extraction failed");

      const { fields, source, textUnavailable } = (await res.json()) as {
        fields: ExtractedFields;
        source: "byok" | "heuristic" | "llm" | "none";
        textUnavailable?: boolean;
      };
      const filledCount = countScannedFields(fields);
      if (filledCount > 0) {
        applyExtractedFields(fields);
        setExtractionUsed(true);
        setAutoFilled(autoFilledFields(descriptionRef.current?.form, source === "none" ? "heuristic" : source));
      }
      setScanMessage(extractionMessage(source, filledCount, textUnavailable));
    } catch {
      setScanMessage("Couldn't scan this invoice. You can still attach it and fill in fields manually.");
    } finally {
      setScanning(false);
    }
  }

  async function handleBarcodeLookup(codeOverride?: string) {
    const code = (codeOverride ?? barcodeRef.current?.value ?? "").trim();
    if (!code) return;

    setLookingUp(true);
    setLookupMessage(null);
    try {
      const res = await fetch(`/api/products/barcode?code=${encodeURIComponent(code)}`);
      if (res.status === 404) {
        setLookupMessage("Barcode saved. Automatic lookup isn't enabled on this server.");
        return;
      }
      if (!res.ok) {
        setLookupMessage("Couldn't look up this barcode. Fill in remaining details manually.");
        return;
      }

      const { fields, found, reason } = (await res.json()) as {
        fields: ExtractedFields;
        found: boolean;
        reason?: "not_found" | "rate_limited" | "network_error";
      };
      if (found) {
        applyExtractedFields(fields);
        setExtractionUsed(true);
        setAutoFilled(autoFilledFields(descriptionRef.current?.form, "heuristic"));
        setLookupMessage("Filled in from the barcode. Review the details before saving.");
      } else if (reason === "rate_limited") {
        setLookupMessage(
          "Barcode lookup is rate-limited right now. Try again shortly, or fill in the details yourself.",
        );
      } else if (reason === "network_error") {
        setLookupMessage("Couldn't reach the barcode lookup service. Fill in remaining details manually.");
      } else {
        setLookupMessage("Nothing found for this barcode.");
      }
    } catch {
      setLookupMessage("Couldn't look up this barcode. Fill in remaining details manually.");
    } finally {
      setLookingUp(false);
    }
  }

  function handleBarcodeDetected(code: string) {
    if (barcodeRef.current) barcodeRef.current.value = code;
    setScannerOpen(false);
    if (!product && barcodeLookupEnabled) handleBarcodeLookup(code);
  }

  if (pendingOp === undefined) {
    return <p className="text-sm text-muted">Loading…</p>;
  }

  // The dates and money fields, placed below: a Warranty keeps its order; an
  // Item has the Warranty's end date after the box that switches it on.
  const purchaseField = (
        <Field label="Purchase date" htmlFor="purchaseDate">
          <DateInput
            ref={purchaseDateRef}
            id="purchaseDate"
            name="purchaseDate"
            defaultValue={effectiveValues?.purchaseDate ?? toDateInputValue(product?.purchaseDate)}
            onChange={readDates}
            className={inputClass}
          />
        </Field>
  );
  const warrantyBox = (
          <div className="md:col-span-2">
            <input type="hidden" name="warrantySection" value="1" />
            <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
              <input
                type="checkbox"
                name="hasWarranty"
                checked={hasWarranty}
                onChange={(event) => {
                  setWarrantyTicked(event.target.checked);
                }}
              />
              This item has a warranty
            </label>
            {item?.hasWarranty && !hasWarranty && (
              <p className="mt-1 text-sm text-muted">Saving removes this item&apos;s warranty and its reminders.</p>
            )}
          </div>
  );
  const endDateField = (
        <div className={hasWarranty ? undefined : "hidden"}>
        <Field label="Warranty end date" htmlFor="warrantyEndDate">
          <DateInput
            ref={warrantyEndDateRef}
            id="warrantyEndDate"
            name="warrantyEndDate"
            defaultValue={
            effectiveValues?.warrantyEndDate ?? toDateInputValue(product?.warrantyEndDate)
            }
            onChange={readDates}
            aria-describedby={endDate ? undefined : "warrantyEndDate-note"}
            className={inputClass}
          />
          {!endDate && <EndDateNote id="warrantyEndDate-note" />}
          <WarrantyLengthOffer
            purchaseDate={purchaseDate}
            endDate={endDate}
            months={warrantyMonths}
            onUse={(day) => {
              if (warrantyEndDateRef.current) warrantyEndDateRef.current.value = day;
              readDates();
              // The offer goes once taken: keep the keyboard's place.
              warrantyEndDateRef.current?.focus();
            }}
          />
        </Field>
        </div>
  );
  const priceField = (
        <Field label="Price" htmlFor="price">
          <AmountInput
            ref={priceRef}
            id="price"
            name="price"
            min={0}
            currency={effectiveValues?.currency ?? product?.currency ?? defaultCurrency}
            defaultValue={effectiveValues?.price ?? moneyInputValue(product?.price, product?.currency)}
            className={inputClass}
          />
        </Field>
  );
  const currencyField = (
        <Field label="Currency" htmlFor="currency">
          <CurrencySelect
            name="currency"
            defaultValue={effectiveValues?.currency ?? product?.currency ?? defaultCurrency}
          />
        </Field>
  );

  return (
    <form
      {...(pendingOp ? { onSubmit: handlePendingSubmit } : { action: formAction })}
      className="space-y-6"
    >
      {pendingOp && (
        <p className={bannerClass("warning")}>
          Editing an offline entry that hasn&apos;t synced yet. Saving updates it in place.
        </p>
      )}
      {!product && (
        <div>
          <Card className="space-y-2">
            <p className="flex items-center gap-2 text-sm font-medium">
              <Upload size={16} />
              Upload an invoice to fill in the details
            </p>
            <FileDropZone name="invoiceFile" onFileSelected={handleFileChange} />
            {scanning && (
              <p role="status" aria-live="polite" className="text-sm text-muted">
                Scanning invoice…
              </p>
            )}
            {!scanning && scanMessage && (
              <p role="status" aria-live="polite" className="text-sm text-muted">
                {scanMessage}
              </p>
            )}
          </Card>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Description" htmlFor="description" required>
          <input
            ref={descriptionRef}
            id="description"
            name="description"
            required
            defaultValue={effectiveValues?.description ?? product?.description}
            placeholder="e.g. 65-inch QLED TV"
            className={inputClass}
          />
        </Field>

        <Field label="Brand" htmlFor="manufacturer">
          <input
            ref={manufacturerRef}
            id="manufacturer"
            name="manufacturer"
            defaultValue={effectiveValues?.manufacturer ?? product?.manufacturer ?? ""}
            placeholder="e.g. Samsung"
            className={inputClass}
          />
        </Field>

        {item ? (
          <>
            {priceField}
            {currencyField}
            {warrantyBox}
            {purchaseField}
            {endDateField}
          </>
        ) : (
          <>
            {purchaseField}
            {endDateField}
            {priceField}
            {currencyField}
          </>
        )}
      </div>

      {/* #361 — the dates and price that drive Reminders and Spend stay above. */}
      <FormSection
        title="More details"
        hint={item ? "Category, location, model, serial, retailer, notes" : "Model, serial, retailer, notes"}
        defaultOpen={hasAnyValue([
          effectiveValues?.category ?? item?.category,
          effectiveValues?.location ?? item?.location,
          effectiveValues?.model ?? product?.model,
          effectiveValues?.vendor ?? product?.vendor,
          effectiveValues?.serialNumber ?? product?.serialNumber,
          effectiveValues?.barcode ?? product?.barcode,
          effectiveValues?.propertyId ?? product?.propertyId,
          effectiveValues?.notes ?? product?.notes,
        ])}
      >
        <div className="grid gap-4 md:grid-cols-2">
          {item && (
            <>
              <Field label="Category" htmlFor="category">
                <SelectWrapper>
                  <select
                    id="category"
                    name="category"
                    defaultValue={effectiveValues?.category ?? item.category ?? ""}
                    className={selectClass}
                  >
                    <option value="">No category</option>
                    {INVENTORY_ITEM_CATEGORIES.map((category) => (
                      <option key={category} value={category}>
                        {CATEGORY_LABEL.get(category) ?? category}
                      </option>
                    ))}
                  </select>
                </SelectWrapper>
              </Field>
              <Field label="Location" htmlFor="location">
                <input
                  id="location"
                  name="location"
                  defaultValue={effectiveValues?.location ?? item.location ?? ""}
                  placeholder="e.g. Garage"
                  className={inputClass}
                />
              </Field>
            </>
          )}
          <Field label="Model" htmlFor="model">
            <input
              ref={modelRef}
              id="model"
              name="model"
              defaultValue={effectiveValues?.model ?? product?.model ?? ""}
              placeholder="e.g. QN65Q80"
              className={inputClass}
            />
          </Field>

          <Field label="Vendor / retailer" htmlFor="vendor">
            <input
              ref={vendorRef}
              id="vendor"
              name="vendor"
              defaultValue={effectiveValues?.vendor ?? product?.vendor ?? ""}
              placeholder="e.g. JB Hi-Fi"
              className={inputClass}
            />
          </Field>

          <Field label="Serial number" htmlFor="serialNumber">
            <input
              ref={serialNumberRef}
              id="serialNumber"
              name="serialNumber"
              defaultValue={effectiveValues?.serialNumber ?? product?.serialNumber ?? ""}
              className={inputClass}
            />
          </Field>

          <Field label="Barcode (UPC/EAN)" htmlFor="barcode">
            <div className="flex gap-2">
              <input
                ref={barcodeRef}
                id="barcode"
                name="barcode"
                defaultValue={effectiveValues?.barcode ?? product?.barcode ?? ""}
                placeholder="e.g. 9310036001234"
                className={inputClass}
              />
              <button
                type="button"
                onClick={() => {
                  setScannerOpen(true);
                }}
                aria-label="Scan barcode"
                title="Scan barcode"
                className={buttonClass("secondary")}
              >
                <ScanBarcode size={16} />
              </button>
            </div>
            {!product && barcodeLookupEnabled && (
              <button
                type="button"
                onClick={() => {
                  void handleBarcodeLookup();
                }}
                disabled={lookingUp}
                className={`mt-1 text-xs font-medium text-accent hover:underline ${disabledClass}`}
              >
                {lookingUp ? "Looking up…" : "Look up barcode"}
              </button>
            )}
            {lookupMessage && <p className="mt-1 text-sm text-muted">{lookupMessage}</p>}
          </Field>

          <LinkedToField
            id="linkedTo"
            properties={properties}
            homeEnabled={homeEnabled}
            recordNoun={noun}
            defaultValue={{ propertyId: effectiveValues?.propertyId ?? product?.propertyId ?? "" }}
            withHiddenInputs
            selectClassName={selectClass}
            chevron
          />
        </div>
        <Field label="Notes" htmlFor="notes">
          <textarea
            id="notes"
            name="notes"
            rows={4}
            defaultValue={effectiveValues?.notes ?? product?.notes ?? ""}
            className={textareaClass}
          />
        </Field>
        {!product && (
          <div className="space-y-2">
            <p className="flex items-center gap-2 text-sm font-medium">
              <Upload size={16} />
              {item ? "Photo of the item (optional)" : "Photo of the product (optional)"}
            </p>
            <FileDropZone
              name="photoFile"
              accept="image/*"
              label="Drag a photo here or click to browse"
              touchLabel="Choose a photo"
              hint="JPG, PNG or WEBP, up to 15MB"
            />
          </div>
        )}
      </FormSection>

      {item && (
        <fieldset className={hasWarranty ? "space-y-3 rounded-lg border border-border p-4" : "hidden"}>
          <legend className="px-1 text-sm font-medium">Warranty tracking</legend>
          <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
            <input
              type="checkbox"
              name="warrantyRegistered"
              defaultChecked={state?.values ? state.values.warrantyRegistered === "on" : item.warrantyRegistered}
            />
            Warranty registered
          </label>
          <label className="flex items-center gap-2 text-sm pointer-coarse:min-h-11">
            <input
              type="checkbox"
              name="warrantyExtended"
              defaultChecked={state?.values ? state.values.warrantyExtended === "on" : item.warrantyExtended}
            />
            Extended warranty purchased
          </label>
        </fieldset>
      )}

      <div className={hasWarranty ? undefined : "hidden"}>
      <FormSection
        title="Reminders"
        hint="Household default unless changed"
        defaultOpen={hasOwnThresholds(
          effectiveValues?.reminderDaysBefore ?? product?.reminderDaysBefore,
          defaultReminderDays,
        )}
      >
        <ReminderThresholdsField
          defaultValue={effectiveValues?.reminderDaysBefore ?? product?.reminderDaysBefore ?? ""}
          householdDefault={defaultReminderDays}
          before="the warranty ends"
          srOnlyLegend
        />
      </FormSection>
      </div>

      {extractionUsed && <ExtractionReviewNote fields={autoFilled} />}
      <input type="hidden" name="extractionUsed" value={extractionUsed ? "1" : "0"} />

      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />

      <FormActions cancelHref={cancelHref}>
        <SubmitButton>{pendingOp || product ? "Save changes" : item ? "Add item" : "Add warranty"}</SubmitButton>
        {/* An Item has no review step yet, so nothing is left waiting for one. */}
        {extractionUsed && !item && <SaveForLaterButton />}
      </FormActions>

      {scannerOpen && (
        <BarcodeScanner
          onDetected={handleBarcodeDetected}
          onClose={() => setScannerOpen(false)}
        />
      )}
    </form>
  );
}
