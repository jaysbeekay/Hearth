"use client";

import { moneyInputValue } from "@/lib/utils";
import { useActionState, useRef, useState } from "react";
import { Upload } from "lucide-react";
import type { RentalAgreementModel } from "@/generated/prisma/models";
import type { ActionState } from "@/lib/actions/auth";
import { SubmitButton } from "@/components/SubmitButton";
import { FormActions } from "@/components/FormActions";
import { ReminderThresholdsField } from "@/components/ReminderThresholdsField";
import { FormMessage } from "@/components/FormMessage";
import { Field } from "@/components/FormField";
import { inputClass, textareaClass } from "@/components/SelectWrapper";
import { CurrencySelect } from "@/components/CurrencySelect";
import { FileDropZone } from "@/components/FileDropZone";
import { applyIfEmpty, applyScannedCurrency, extractionMessage } from "@/lib/autoFillHighlight";
import { countScannedFields } from "@/lib/documents/scannedCurrency";
import { makeOfflineAwareAction } from "@/lib/offlineQueue";
import { DateInput } from "@/components/DateInput";
import { Card } from "@/components/ui/Card";
import { AmountInput } from "@/components/AmountInput";

function toDateInputValue(date: Date | null | undefined) {
  if (!date) return "";
  return new Date(date).toISOString().slice(0, 10);
}

type ExtractedFields = Partial<
  Record<"weeklyRent" | "tenantName" | "leaseStart" | "leaseEnd" | "bondAmount" | "currency", string>
>;

export function RentalAgreementForm({
  action,
  cancelHref,
  agreement,
  propertyId,
  defaultCurrency,
  defaultReminderDays,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  /** Where Cancel goes: the same place as the page's BackLink. */
  cancelHref: string;
  agreement?: RentalAgreementModel;
  propertyId?: string;
  defaultCurrency?: string;
  /** The household default Reminder thresholds, which a blank field uses (#388). */
  defaultReminderDays: string;
}) {
  const offlineAwareAction = makeOfflineAwareAction(
    action,
    () => ({
      label: agreement ? "Update tenancy" : "Add tenancy",
      entity: "rentalAgreement",
      operation: agreement ? "update" : "create",
      entityId: agreement?.id,
      parentId: agreement?.propertyId ?? propertyId,
      baseUpdatedAt: agreement?.updatedAt?.toISOString(),
    }),
    { success: "Saved offline. It will sync when you reconnect." },
  );

  const [state, formAction] = useActionState<ActionState, FormData>(offlineAwareAction, null);
  const [scanning, setScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);

  const weeklyRentRef = useRef<HTMLInputElement>(null);
  const tenantNameRef = useRef<HTMLInputElement>(null);
  const leaseStartRef = useRef<HTMLInputElement>(null);
  const leaseEndRef = useRef<HTMLInputElement>(null);
  const bondAmountRef = useRef<HTMLInputElement>(null);

  function applyExtractedFields(fields: ExtractedFields) {
    applyScannedCurrency([weeklyRentRef.current, bondAmountRef.current], fields.currency, defaultCurrency);
    applyIfEmpty(weeklyRentRef.current, fields.weeklyRent);
    applyIfEmpty(tenantNameRef.current, fields.tenantName);
    applyIfEmpty(leaseStartRef.current, fields.leaseStart);
    applyIfEmpty(leaseEndRef.current, fields.leaseEnd);
    applyIfEmpty(bondAmountRef.current, fields.bondAmount);
  }

  async function handleFileChange(file: File | null) {
    if (!file) return;

    setScanning(true);
    setScanMessage(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/home/lease-extract", { method: "POST", body });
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
      setScanMessage("Couldn't scan this document. You can still fill in the fields manually.");
    } finally {
      setScanning(false);
    }
  }

  return (
    <form action={formAction} className="space-y-6">
      {!agreement && (
        <Card className="space-y-2">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Upload size={16} />
            Save time: upload the tenancy agreement and Hearth fills in the details
          </p>
          <FileDropZone name="leaseFile" onFileSelected={handleFileChange} />
          {scanning && (
            <p role="status" aria-live="polite" className="text-sm text-muted">
              Scanning tenancy agreement…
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
        <Field label="Weekly rent" htmlFor="weeklyRent" required>
          <AmountInput
            ref={weeklyRentRef}
            id="weeklyRent"
            name="weeklyRent"
            min={0}
            currency={state?.values?.currency ?? agreement?.currency ?? defaultCurrency}
            required
            defaultValue={state?.values?.weeklyRent ?? moneyInputValue(agreement?.weeklyRent, agreement?.currency)}
            placeholder="e.g. 650"
            className={inputClass}
          />
        </Field>

        <Field label="Management fee (%)" htmlFor="managementFeePercent">
          <input
            id="managementFeePercent"
            name="managementFeePercent"
            type="number"
            min={0}
            max={100}
            step="0.01"
            defaultValue={
              state?.values?.managementFeePercent ?? agreement?.managementFeePercent ?? ""
            }
            placeholder="e.g. 8.5"
            className={inputClass}
          />
        </Field>

        <Field label="Tenant name" htmlFor="tenantName">
          <input
            ref={tenantNameRef}
            id="tenantName"
            name="tenantName"
            defaultValue={state?.values?.tenantName ?? agreement?.tenantName ?? ""}
            placeholder="e.g. Smith family"
            className={inputClass}
          />
        </Field>

        <Field label="Bond amount" htmlFor="bondAmount">
          <AmountInput
            ref={bondAmountRef}
            id="bondAmount"
            name="bondAmount"
            min={0}
            currency={state?.values?.currency ?? agreement?.currency ?? defaultCurrency}
            defaultValue={state?.values?.bondAmount ?? moneyInputValue(agreement?.bondAmount, agreement?.currency)}
            placeholder="e.g. 2600"
            className={inputClass}
          />
        </Field>

        <Field label="Lease start" htmlFor="leaseStart">
          <DateInput
            ref={leaseStartRef}
            id="leaseStart"
            name="leaseStart"
            defaultValue={state?.values?.leaseStart ?? toDateInputValue(agreement?.leaseStart)}
            className={inputClass}
          />
        </Field>

        <Field label="Lease end" htmlFor="leaseEnd">
          <DateInput
            ref={leaseEndRef}
            id="leaseEnd"
            name="leaseEnd"
            defaultValue={state?.values?.leaseEnd ?? toDateInputValue(agreement?.leaseEnd)}
            className={inputClass}
          />
        </Field>

        <Field label="Currency" htmlFor="currency">
          <CurrencySelect
            name="currency"
            defaultValue={state?.values?.currency ?? agreement?.currency ?? defaultCurrency}
          />
        </Field>

        <div className="md:col-span-2">
          <ReminderThresholdsField
            defaultValue={state?.values?.reminderDaysBefore ?? agreement?.reminderDaysBefore ?? ""}
            householdDefault={defaultReminderDays}
            before="the lease ends"
          />
        </div>
      </div>

      <Field label="Notes" htmlFor="notes">
        <textarea
          id="notes"
          name="notes"
          rows={3}
          defaultValue={state?.values?.notes ?? agreement?.notes ?? ""}
          className={textareaClass}
        />
      </Field>

      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />

      <FormActions cancelHref={cancelHref}>
        <SubmitButton>{agreement ? "Save changes" : "Add tenancy"}</SubmitButton>
      </FormActions>
    </form>
  );
}