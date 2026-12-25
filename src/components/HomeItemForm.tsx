"use client";

import { useActionState, useRef, useState } from "react";
import { Upload } from "lucide-react";
import type { HomeItemModel } from "@/generated/prisma/models";
import type { ActionState } from "@/lib/actions/auth";
import { SubmitButton } from "@/components/SubmitButton";
import { FormActions } from "@/components/FormActions";
import { FormMessage } from "@/components/FormMessage";
import { Field } from "@/components/FormField";
import { HOME_ITEM_TYPES } from "@/lib/validation/home";
import { HOME_ITEM_TYPE_LABELS, moneyInputValue } from "@/lib/utils";
import { SelectWrapper, inputClass, textareaClass, selectClass } from "@/components/SelectWrapper";
import { CurrencySelect } from "@/components/CurrencySelect";
import { FileDropZone } from "@/components/FileDropZone";
import { applyIfEmpty, applyScannedCurrency, markAutoFilled, extractionMessage } from "@/lib/autoFillHighlight";
import { countScannedFields } from "@/lib/documents/scannedCurrency";
import { makeOfflineAwareAction } from "@/lib/offlineQueue";
import { DateInput } from "@/components/DateInput";
import { Card } from "@/components/ui/Card";
import { AmountInput } from "@/components/AmountInput";
import { checkboxLabelClass } from "@/lib/ui";

function toDateInputValue(date: Date | null | undefined) {
  if (!date) return "";
  return new Date(date).toISOString().slice(0, 10);
}

type ExtractedFields = Partial<Record<"type" | "title" | "provider" | "date" | "cost" | "currency", string>>;

export function HomeItemForm({
  action,
  cancelHref,
  item,
  propertyId,
  defaultCurrency,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  /** Where Cancel goes: the same place as the page's BackLink. */
  cancelHref: string;
  item?: HomeItemModel;
  propertyId?: string;
  defaultCurrency?: string;
}) {
  const offlineAwareAction = makeOfflineAwareAction(
    action,
    () => ({
      label: item ? `Update maintenance record: ${item.title}` : "Add maintenance record",
      entity: "homeItem",
      operation: item ? "update" : "create",
      entityId: item?.id,
      parentId: item?.propertyId ?? propertyId,
      baseUpdatedAt: item?.updatedAt?.toISOString(),
    }),
    { success: "Saved offline. It will sync when you reconnect." },
  );

  const [state, formAction] = useActionState<ActionState, FormData>(offlineAwareAction, null);
  const [scanning, setScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);

  const typeRef = useRef<HTMLSelectElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const providerRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const costRef = useRef<HTMLInputElement>(null);

  function applyExtractedFields(fields: ExtractedFields) {
    // type has no "unset" option (always defaults to HOME_ITEM_TYPES[0]), so
    // it's always overwritten by design — there's no empty state to guard.
    if (fields.type && typeRef.current) {
      typeRef.current.value = fields.type;
      markAutoFilled(typeRef.current);
    }
    applyIfEmpty(titleRef.current, fields.title);
    applyIfEmpty(providerRef.current, fields.provider);
    applyIfEmpty(dateRef.current, fields.date);
    applyScannedCurrency([costRef.current], fields.currency, defaultCurrency);
    applyIfEmpty(costRef.current, fields.cost);
  }

  async function handleFileChange(file: File | null) {
    if (!file) return;

    setScanning(true);
    setScanMessage(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/home/extract", { method: "POST", body });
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

  return (
    <form action={formAction} className="space-y-6">
      {!item && (
        <Card className="space-y-2">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Upload size={16} />
            Save time: upload a receipt or invoice and Hearth fills in the details
          </p>
          <FileDropZone name="file" onFileSelected={handleFileChange} />
          {scanning && (
            <p role="status" aria-live="polite" className="text-sm text-muted">
              Scanning document…
            </p>
          )}
          {!scanning && scanMessage && (
            <p role="status" aria-live="polite" className="text-sm text-muted">
              {scanMessage}
            </p>
          )}
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Type" htmlFor="type" required>
          <SelectWrapper>
            <select
              ref={typeRef}
              id="type"
              name="type"
              required
              defaultValue={state?.values?.type ?? item?.type ?? HOME_ITEM_TYPES[0]}
              className={selectClass}
            >
              {HOME_ITEM_TYPES.map((value) => (
                <option key={value} value={value}>
                  {HOME_ITEM_TYPE_LABELS[value]}
                </option>
              ))}
            </select>
          </SelectWrapper>
        </Field>

        <Field label="Title" htmlFor="title" required>
          <input
            ref={titleRef}
            id="title"
            name="title"
            required
            defaultValue={state?.values?.title ?? item?.title}
            placeholder="e.g. Alarm ethernet module install"
            className={inputClass}
          />
        </Field>

        <Field label="Provider" htmlFor="provider">
          <input
            ref={providerRef}
            id="provider"
            name="provider"
            defaultValue={state?.values?.provider ?? item?.provider ?? ""}
            placeholder="e.g. Securitywise"
            className={inputClass}
          />
        </Field>

        <Field label="Date" htmlFor="date">
          <DateInput
            ref={dateRef}
            id="date"
            name="date"
            defaultValue={state?.values?.date ?? toDateInputValue(item?.date)}
            className={inputClass}
          />
        </Field>

        <Field label="Cost" htmlFor="cost">
          <AmountInput
            ref={costRef}
            id="cost"
            name="cost"
            min={0}
            currency={state?.values?.currency ?? item?.currency ?? defaultCurrency}
            defaultValue={state?.values?.cost ?? moneyInputValue(item?.cost, item?.currency)}
            className={inputClass}
          />
        </Field>

        <Field label="Currency" htmlFor="currency">
          <CurrencySelect
            name="currency"
            defaultValue={state?.values?.currency ?? item?.currency ?? defaultCurrency}
          />
        </Field>
      </div>

      <div className="flex items-center gap-2">
        <input
          id="isTaxDeductible"
          name="isTaxDeductible"
          type="checkbox"
          defaultChecked={
            state?.values?.isTaxDeductible != null
              ? state.values.isTaxDeductible === "on"
              : (item?.isTaxDeductible ?? false)
          }
          className="size-4 rounded border-border accent-accent"
        />
        <label htmlFor="isTaxDeductible" className={checkboxLabelClass}>
          Tax deductible
        </label>
      </div>

      <Field label="Notes" htmlFor="notes">
        <textarea
          id="notes"
          name="notes"
          rows={4}
          defaultValue={state?.values?.notes ?? item?.notes ?? ""}
          className={textareaClass}
        />
      </Field>

      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />

      <FormActions cancelHref={cancelHref}>
        <SubmitButton>{item ? "Save changes" : "Add maintenance record"}</SubmitButton>
      </FormActions>
    </form>
  );
}