"use client";

import { moneyInputValue } from "@/lib/utils";
import { useActionState, useEffect, useRef, useState } from "react";
import { CurrencySelect } from "@/components/CurrencySelect";
import { useRouter, useSearchParams } from "next/navigation";
import { Upload } from "lucide-react";
import type { InventoryItemModel } from "@/generated/prisma/models";
import type { ActionState } from "@/lib/actions/auth";
import { SubmitButton } from "@/components/SubmitButton";
import { FormActions } from "@/components/FormActions";
import { FormMessage } from "@/components/FormMessage";
import { Field } from "@/components/FormField";
import { INVENTORY_ITEM_CATEGORIES } from "@/lib/validation/inventory";
import { SelectWrapper, inputClass, textareaClass, selectClass } from "@/components/SelectWrapper";
import { FileDropZone } from "@/components/FileDropZone";
import { applyIfEmpty, applyScannedCurrency, markAutoFilled, extractionMessage } from "@/lib/autoFillHighlight";
import { countScannedFields } from "@/lib/documents/scannedCurrency";
import {
  makeOfflineAwareAction,
  getOperationById,
  updateOperationFormValues,
  serializeFormData,
  type QueuedOperation,
} from "@/lib/offlineQueue";
import { DateInput } from "@/components/DateInput";
import { bannerClass } from "@/lib/ui";
import { Card } from "@/components/ui/Card";
import { AmountInput } from "@/components/AmountInput";

const CATEGORY_LABELS: Record<string, string> = {
  APPLIANCE: "Appliance",
  ELECTRONICS: "Electronics",
  FURNITURE: "Furniture",
  TOOL: "Tool",
  CLOTHING: "Clothing",
  SPORTING: "Sporting",
  BOOK: "Book",
  MEDIA: "Media",
  OTHER: "Other",
};

function toDateInputValue(date: Date | null | undefined) {
  if (!date) return "";
  return new Date(date).toISOString().slice(0, 10);
}

type ExtractedFields = Partial<Record<"category" | "label" | "brand" | "model" | "serialNumber" | "purchaseDate" | "purchasePrice" | "currency", string>>;

export function InventoryItemForm({
  action,
  cancelHref,
  item,
  products = [],
  itemRoute = false,
  defaultCurrency,
}: {
  /** The member's own currency, for a new Item. */
  defaultCurrency?: string;
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  /** Where Cancel goes: the same place as the page's BackLink. */
  cancelHref: string;
  item?: InventoryItemModel;
  products?: { id: string; description: string }[];
  itemRoute?: boolean;
}) {
  const offlineAwareAction = makeOfflineAwareAction(
    action,
    () => ({
      label: item ? `Update item: ${item.label}` : "Add item",
      entity: "inventoryItem",
      operation: item ? "update" : "create",
      entityId: item?.id,
      baseUpdatedAt: item?.updatedAt?.toISOString(),
    }),
    { success: "Saved offline. It will sync when you reconnect." },
  );

  const [state, formAction] = useActionState<ActionState, FormData>(offlineAwareAction, null);
  const [scanning, setScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);

  const router = useRouter();
  const pendingOpId = useSearchParams().get("pendingOpId");
  const [pendingOp, setPendingOp] = useState<QueuedOperation | null | undefined>(
    pendingOpId ? undefined : null,
  );
  useEffect(() => {
    if (!pendingOpId) return;
    getOperationById(pendingOpId).then((op) => setPendingOp(op ?? null));
  }, [pendingOpId]);
  const effectiveValues = state?.values ?? pendingOp?.formValues;

  async function handlePendingSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!pendingOp) return;
    const { values } = serializeFormData(new FormData(e.currentTarget));
    await updateOperationFormValues(pendingOp.id, values);
    router.push(itemRoute ? "/items" : "/inventory");
  }

  const categoryRef = useRef<HTMLSelectElement>(null);
  const labelRef = useRef<HTMLInputElement>(null);
  const brandRef = useRef<HTMLInputElement>(null);
  const modelRef = useRef<HTMLInputElement>(null);
  const serialNumberRef = useRef<HTMLInputElement>(null);
  const purchaseDateRef = useRef<HTMLInputElement>(null);
  const purchasePriceRef = useRef<HTMLInputElement>(null);

  function applyExtractedFields(fields: ExtractedFields) {
    // category has no "unset" option (always defaults to "OTHER"), so it's
    // always overwritten by design — there's no empty state to guard.
    if (fields.category && categoryRef.current) {
      categoryRef.current.value = fields.category;
      markAutoFilled(categoryRef.current);
    }
    applyIfEmpty(labelRef.current, fields.label);
    applyIfEmpty(brandRef.current, fields.brand);
    applyIfEmpty(modelRef.current, fields.model);
    applyIfEmpty(serialNumberRef.current, fields.serialNumber);
    applyIfEmpty(purchaseDateRef.current, fields.purchaseDate);
    applyScannedCurrency([purchasePriceRef.current], fields.currency, defaultCurrency);
    applyIfEmpty(purchasePriceRef.current, fields.purchasePrice);
  }

  async function handleFileChange(file: File | null) {
    if (!file) return;

    setScanning(true);
    setScanMessage(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/inventory/extract", { method: "POST", body });
      if (!res.ok) throw new Error("Extraction failed");

      const { fields, source, textUnavailable } = (await res.json()) as {
        fields: ExtractedFields;
        source: "byok" | "heuristic" | "llm" | "none";
        textUnavailable?: boolean;
      };
      const filledCount = countScannedFields(fields);
      if (filledCount > 0) applyExtractedFields(fields);
      setScanMessage(extractionMessage(source, filledCount, textUnavailable));
    } catch {
      setScanMessage("Couldn't scan this document. You can still attach it and fill in fields manually.");
    } finally {
      setScanning(false);
    }
  }

  if (pendingOp === undefined) {
    return <p className="text-sm text-muted">Loading…</p>;
  }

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
      {!item && (
        <Card className="space-y-2">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Upload size={16} />
            Save time: upload a receipt or invoice and Hearth fills in the details
          </p>
          <FileDropZone
            name="file"
            accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx"
            onFileSelected={handleFileChange}
          />
          {scanning && (
            <p role="status" aria-live="polite" className="text-xs text-muted">
              Scanning document…
            </p>
          )}
          {scanMessage && (
            <p role="status" aria-live="polite" className="text-xs text-muted">
              {scanMessage}
            </p>
          )}
        </Card>
      )}

      <Field label="Label" htmlFor="label" required>
        <input
          ref={labelRef}
          id="label"
          name="label"
          required
          defaultValue={effectiveValues?.label ?? item?.label ?? ""}
          placeholder="e.g. KitchenAid Stand Mixer"
          className={inputClass}
        />
      </Field>

      <Field label="Category" htmlFor="category">
        <SelectWrapper>
          <select
            ref={categoryRef}
            id="category"
            name="category"
            defaultValue={effectiveValues?.category ?? item?.category ?? "OTHER"}
            className={selectClass}
          >
            {INVENTORY_ITEM_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {CATEGORY_LABELS[cat] ?? cat}
              </option>
            ))}
          </select>
        </SelectWrapper>
      </Field>

      <div className="grid grid-cols-2 gap-4">
        <Field label="Brand" htmlFor="brand">
          <input
            ref={brandRef}
            id="brand"
            name="brand"
            defaultValue={effectiveValues?.brand ?? item?.brand ?? ""}
            className={inputClass}
          />
        </Field>

        <Field label="Model" htmlFor="model">
          <input
            ref={modelRef}
            id="model"
            name="model"
            defaultValue={effectiveValues?.model ?? item?.model ?? ""}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Field label="Serial number" htmlFor="serialNumber">
          <input
            ref={serialNumberRef}
            id="serialNumber"
            name="serialNumber"
            defaultValue={effectiveValues?.serialNumber ?? item?.serialNumber ?? ""}
            className={inputClass}
          />
        </Field>

        <Field label="Purchase date" htmlFor="purchaseDate">
          <DateInput
            ref={purchaseDateRef}
            id="purchaseDate"
            name="purchaseDate"
            defaultValue={effectiveValues?.purchaseDate ?? toDateInputValue(item?.purchaseDate)}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Field label="Purchase price" htmlFor="purchasePrice">
          <AmountInput
            ref={purchasePriceRef}
            id="purchasePrice"
            name="purchasePrice"
            currency={item?.currency}
            min="0"
            defaultValue={effectiveValues?.purchasePrice ?? moneyInputValue(item?.purchasePrice, item?.currency)}
            placeholder="0.00"
            className={inputClass}
          />
        </Field>

        <Field label="Currency" htmlFor="currency">
          <CurrencySelect
            name="currency"
            defaultValue={effectiveValues?.currency ?? item?.currency ?? defaultCurrency}
          />
        </Field>
      </div>

      <Field label="Location" htmlFor="location">
        <input
          id="location"
          name="location"
          defaultValue={effectiveValues?.location ?? item?.location ?? ""}
          placeholder="e.g. Kitchen, Garage"
          className={inputClass}
        />
      </Field>

      <Field label="Notes" htmlFor="notes">
        <textarea
          id="notes"
          name="notes"
          rows={3}
          defaultValue={effectiveValues?.notes ?? item?.notes ?? ""}
          className={textareaClass}
        />
      </Field>

      <fieldset className="space-y-3 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-medium">Warranty tracking</legend>
        <label className="flex items-center gap-2 text-sm pointer-coarse:-mt-3 pointer-coarse:min-h-11">
          <input type="checkbox" name="warrantyRegistered" defaultChecked={effectiveValues?.warrantyRegistered === "on" || item?.warrantyRegistered} />
          Warranty registered
        </label>
        <label className="flex items-center gap-2 text-sm pointer-coarse:-mt-3 pointer-coarse:mb-0 pointer-coarse:min-h-11">
          <input type="checkbox" name="warrantyExtended" defaultChecked={effectiveValues?.warrantyExtended === "on" || item?.warrantyExtended} />
          Extended warranty purchased
        </label>
        <Field label="Linked warranty (optional)" htmlFor="warrantyProductId">
          <SelectWrapper>
            <select
              id="warrantyProductId"
              name="warrantyProductId"
              defaultValue={effectiveValues?.warrantyProductId ?? item?.warrantyProductId ?? ""}
              className={selectClass}
            >
              <option value="">No linked warranty</option>
              {/* A current link that isn't in the list must still be the
                  selected option, or saving would post it blank and unlink it. */}
              {item?.warrantyProductId && !products.some((product) => product.id === item.warrantyProductId) && (
                <option value={item.warrantyProductId}>Current warranty</option>
              )}
              {products.map((product) => (
                <option key={product.id} value={product.id}>
                  {product.description}
                </option>
              ))}
            </select>
          </SelectWrapper>
        </Field>
      </fieldset>

      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />

      <FormActions cancelHref={cancelHref}>
        <SubmitButton>{pendingOp || item ? "Save changes" : "Add item"}</SubmitButton>
      </FormActions>
    </form>
  );
}
