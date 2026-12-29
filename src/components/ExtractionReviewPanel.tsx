"use client";

import { useActionState } from "react";
import { AlertCircle } from "lucide-react";
import type { ActionState } from "@/lib/actions/auth";
import { FormMessage } from "@/components/FormMessage";
import { SubmitButton } from "@/components/SubmitButton";
import { inputClass, selectClass, SelectWrapper } from "@/components/SelectWrapper";
import { isAiExtractionSource, type ExtractionSource } from "@/lib/autoFillHighlight";
import { useCanWrite } from "@/components/CanWriteProvider";
import { bannerClass } from "@/lib/ui";
import { amountStep } from "@/lib/currencies";
import { BILLING_LABELS, cn } from "@/lib/utils";

export interface ReviewFieldSpec {
  fieldName: string;
  currentValue: string;
  /** Shown beside an amount (#920). */
  currency?: string;
  source: string;
  confidence: number | null;
}

const FIELD_LABELS: Record<string, string> = {
  title: "Title",
  provider: "Provider",
  cost: "Cost",
  billingFrequency: "Billing frequency",
  startDate: "Start date",
  endDate: "End date",
  description: "Description",
  manufacturer: "Brand",
  price: "Price",
  purchaseDate: "Purchase date",
  warrantyEndDate: "Warranty end date",
  model: "Model",
  serialNumber: "Serial number",
  vendor: "Vendor / retailer",
};

const FIELD_LABEL_MAP = new Map<string, string>(Object.entries(FIELD_LABELS));

/** "Cost (EUR)": an amount's label names its currency. */
export function fieldLabel({ fieldName, currency }: ReviewFieldSpec): string {
  const label = FIELD_LABEL_MAP.get(fieldName) ?? fieldName;
  return currency ? `${label} (${currency})` : label;
}

const DATE_FIELDS =new Set(["startDate", "endDate", "purchaseDate", "warrantyEndDate"]);
const NUMBER_FIELDS = new Set(["cost", "price"]);

function inputTypeFor(fieldName: string): string {
  if (DATE_FIELDS.has(fieldName)) return "date";
  if (NUMBER_FIELDS.has(fieldName)) return "number";
  return "text";
}

const BILLING_LABEL_MAP = new Map<string, string>(Object.entries(BILLING_LABELS));

/** What a read-only member sees: a billing frequency by its name, not its code. */
function displayValue({ fieldName, currentValue }: ReviewFieldSpec): string {
  if (fieldName === "billingFrequency") return BILLING_LABEL_MAP.get(currentValue) ?? currentValue;
  return currentValue;
}

/**
 * One field's control, shared with Quick check: a billing frequency is
 * chosen from the form's own list (#958), the rest are typed.
 */
export function ReviewFieldInput({
  id,
  field,
  disabled,
  className,
}: {
  id: string;
  field: ReviewFieldSpec;
  disabled?: boolean;
  className?: string;
}) {
  if (field.fieldName === "billingFrequency") {
    return (
      <SelectWrapper>
        <select id={id} name={id} defaultValue={field.currentValue} disabled={disabled} className={selectClass}>
          <option value="">Not set</option>
          {Object.entries(BILLING_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </SelectWrapper>
    );
  }
  return (
    <input
      id={id}
      name={id}
      type={inputTypeFor(field.fieldName)}
      step={NUMBER_FIELDS.has(field.fieldName) ? amountStep(field.currency, field.currentValue) : undefined}
      defaultValue={field.currentValue}
      disabled={disabled}
      className={cn(inputClass, className)}
    />
  );
}

function sourceLabel(source: string): string {
  if (isAiExtractionSource(source as ExtractionSource)) return "AI";
  if (source === "heuristic") return "Pattern match";
  if (source === "none" || source === "unknown") return "Manually entered";
  return source;
}

// #331 — replaces the one-click "Confirm details" with a per-field review:
// each auto-filled field shows its current value (read from the live
// record, so a manual edit already made is what's shown — see
// getPendingExtractionReview), its source, and its confidence, and can be
// corrected right here before confirming. Reminders stay paused
// (extractionPending) until this is submitted.
export function ExtractionReviewPanel({
  fields,
  action,
}: {
  fields: ReviewFieldSpec[];
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
}) {
  const [state, formAction] = useActionState<ActionState, FormData>(action, null);

  // #400 — read-only members can't confirm, but still need to know the
  // details are unconfirmed and Reminders are held, so they get the same
  // proposed values as plain text.
  const canWrite = useCanWrite();
  if (!canWrite) {
    return (
      <div className={bannerClass("neutral", "space-y-3")}>
        <p className="flex items-center gap-2 text-sm font-medium text-foreground">
          <AlertCircle size={16} className="shrink-0" aria-hidden />
          Needs review: {fields.length} field{fields.length === 1 ? "" : "s"} were filled in
          automatically. Reminders are on hold until a household member confirms them.
        </p>
        <dl className="space-y-2">
          {fields.map((field) => (
            <div key={field.fieldName} className="grid gap-1 sm:grid-cols-[auto_1fr] sm:items-center sm:gap-3">
              <dt className="text-sm font-medium text-foreground">
                {fieldLabel(field)}
              </dt>
              <dd className="flex flex-wrap items-center gap-2 text-sm">
                {displayValue(field) || "—"}
                <span className="rounded bg-current/10 px-1.5 py-0.5 text-xs font-medium text-muted">
                  {sourceLabel(field.source)}
                </span>
                {field.confidence != null && (
                  <span className="text-xs text-muted">
                    {Math.round(field.confidence * 100)}% confidence
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }

  return (
    <form
      action={formAction}
      className={bannerClass("neutral", "space-y-3")}
    >
      <p className="flex items-center gap-2 text-sm font-medium text-foreground">
        <AlertCircle size={16} className="shrink-0" aria-hidden />
        Needs review: {fields.length} field{fields.length === 1 ? "" : "s"} were filled in
        automatically. Reminders are on hold until you confirm them.
      </p>

      <div className="space-y-3">
        {fields.map((field) => (
          <div key={field.fieldName} className="grid gap-1 sm:grid-cols-[auto_1fr] sm:items-center sm:gap-3">
            <label htmlFor={`reviewField:${field.fieldName}`} className="text-sm font-medium text-foreground">
              {fieldLabel(field)}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <ReviewFieldInput id={`reviewField:${field.fieldName}`} field={field} className="max-w-xs" />
              <span className="rounded bg-current/10 px-1.5 py-0.5 text-xs font-medium text-muted">
                {sourceLabel(field.source)}
              </span>
              {field.confidence != null && (
                <span className="text-xs text-muted">
                  {Math.round(field.confidence * 100)}% confidence
                </span>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-3">
        <SubmitButton variant="secondary" pendingText="Confirming…">
          Confirm reviewed details
        </SubmitButton>
        <FormMessage attempt={state} error={state?.error} success={state?.success} />
      </div>
    </form>
  );
}
