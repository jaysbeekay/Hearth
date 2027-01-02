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
import { Upload } from "lucide-react";
import type { ContractModel } from "@/generated/prisma/models";
import type { ActionState } from "@/lib/actions/contracts";
import { SubmitButton } from "@/components/SubmitButton";
import { FormActions } from "@/components/FormActions";
import { ReminderThresholdsField, hasOwnThresholds } from "@/components/ReminderThresholdsField";
import { FormMessage } from "@/components/FormMessage";
import { Field } from "@/components/FormField";
import { FormSection, hasAnyValue } from "@/components/FormSection";
import { guessContractCategory } from "@/lib/contractCategoryGuess";
import { BILLING_FREQUENCIES } from "@/lib/validation/contract";
import {
  billingLabel,
  contractCategoryChoices,
  contractNumberLabel,
  RENEWAL_LABELS,
} from "@/lib/utils";
import { SelectWrapper, inputClass, textareaClass, selectClass } from "@/components/SelectWrapper";
import { EndDateNote, lacksNoticePeriod, NO_BILLING_FREQUENCY_NOTE, NoticePeriodNote } from "@/components/EndDateNote";
import { LinkedToField } from "@/components/LinkedToField";
import { CurrencySelect } from "@/components/CurrencySelect";
import { FileDropZone } from "@/components/FileDropZone";
import {
  makeOfflineAwareAction,
  getOperationById,
  updateOperationFormValues,
  serializeFormData,
  type QueuedOperation,
} from "@/lib/offlineQueue";
import { applyIfEmpty, applyScannedCurrency, extractionMessage, isAiExtractionSource } from "@/lib/autoFillHighlight";
import { countScannedFields } from "@/lib/documents/scannedCurrency";
import { DateInput } from "@/components/DateInput";
import { bannerClass, checkboxLabelClass } from "@/lib/ui";
import { Card } from "@/components/ui/Card";
import { AmountInput } from "@/components/AmountInput";

function toDateInputValue(date: Date | null | undefined) {
  if (!date) return "";
  return new Date(date).toISOString().slice(0, 10);
}

type ExtractedFields = Partial<
  Record<
    | "title"
    | "provider"
    | "contractNumber"
    | "startDate"
    | "endDate"
    | "cost"
    | "billingFrequency"
    | "contactName"
    | "contactPhone"
    | "contactEmail"
    | "currency",
    string
  >
>;

export function ContractForm({
  action,
  cancelHref,
  defaultReminderDays,
  contract,
  defaultCurrency,
  properties = [],
  vehicles = [],
  defaultPropertyId,
  defaultVehicleId,
  defaultCategory,
  homeEnabled = false,
  vehiclesEnabled = false,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  /** Where Cancel goes: the same place as the page's BackLink. */
  cancelHref: string;
  /** #360 — the household's default Reminder thresholds, for the presets. */
  defaultReminderDays: string;
  contract?: ContractModel;
  defaultCurrency?: string;
  properties?: { id: string; label: string }[];
  vehicles?: { id: string; label: string }[];
  // #293 — pre-selects the link when arriving from "Add contract for this
  // property/vehicle" on the asset's own detail page.
  defaultPropertyId?: string;
  defaultVehicleId?: string;
  // #456 - the Category an "Add insurance" / "Add registration" shortcut opens with.
  defaultCategory?: string;
  homeEnabled?: boolean;
  vehiclesEnabled?: boolean;
}) {
  const offlineAwareAction = makeOfflineAwareAction(
    action,
    () => ({
      label: contract ? `Update contract: ${contract.title}` : "Add contract",
      entity: "contract",
      operation: contract ? "update" : "create",
      entityId: contract?.id,
      baseUpdatedAt: contract?.updatedAt?.toISOString(),
    }),
    { success: "Saved offline. It will sync when you reconnect." },
  );

  const [state, formAction] = useActionState<ActionState, FormData>(offlineAwareAction, null);
  const [scanning, setScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  // #200: once a scan populates fields, require an explicit "these look
  // correct" confirmation before the record is treated as fully trusted —
  // see extractionFieldsFromForm in src/lib/actions/contracts.ts.
  const [extractionUsed, setExtractionUsed] = useState(false);
  // #359 — the fields the scan filled in, named above Save.
  const [autoFilled, setAutoFilled] = useState<AutoFilledField[]>([]);
  // #303: a cost without a billing frequency contributes nothing to the
  // dashboard's "Est. monthly spend" — nudge before that surprises the user.
  const [costMissingFrequency, setCostMissingFrequency] = useState(
    () => !!contract?.cost && !contract?.billingFrequency,
  );
  function checkCostMissingFrequency() {
    setCostMissingFrequency(!!costRef.current?.value && !billingFrequencyRef.current?.value);
  }

  // Editing a record that was created offline and hasn't synced yet — there's
  // no server-side row to update, so submitting rewrites the queued
  // operation's formValues in place instead of calling the real action.
  const router = useRouter();
  const pendingOpId = useSearchParams().get("pendingOpId");
  // undefined = still loading from IndexedDB (only relevant when pendingOpId
  // is set) — the field defaultValues below must not mount until this
  // resolves, since defaultValue only takes effect on an input's first mount.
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
    // The button pressed is part of the form: "Save for later review" says so itself (#1114).
    const submitter = (e.nativeEvent as SubmitEvent).submitter;
    const { values } = serializeFormData(new FormData(e.currentTarget, submitter));
    await updateOperationFormValues(pendingOp.id, values);
    router.push("/contracts");
  }

  const titleRef = useRef<HTMLInputElement>(null);
  const providerRef = useRef<HTMLInputElement>(null);
  const contractNumberRef = useRef<HTMLInputElement>(null);
  const startDateRef = useRef<HTMLInputElement>(null);
  const endDateRef = useRef<HTMLInputElement>(null);
  const costRef = useRef<HTMLInputElement>(null);
  const billingFrequencyRef = useRef<HTMLSelectElement>(null);
  const categoryRef = useRef<HTMLSelectElement>(null);
  // #820 — the number's label follows the Category, live; until one is
  // chosen, the value the field starts with decides.
  const [chosenCategory, setChosenCategory] = useState<string>();
  const numberLabel = contractNumberLabel(
    chosenCategory ?? effectiveValues?.category ?? contract?.category ?? defaultCategory,
  );
  // #361 — a cost entered with no frequency chosen defaults to Monthly, the
  // common case; once the person picks a frequency themselves it's theirs.
  const frequencyChosen = useRef(!!contract?.billingFrequency);
  function handleCostChange() {
    const frequency = billingFrequencyRef.current;
    if (frequency && costRef.current?.value && !frequency.value && !frequencyChosen.current) {
      frequency.value = "MONTHLY";
    }
    checkCostMissingFrequency();
  }
  function handleFrequencyChange() {
    frequencyChosen.current = true;
    // #958 — one chosen by hand is no longer the scan's, so it isn't sent
    // for review as a scanned field.
    setAutoFilled((fields) => fields.filter((field) => field.fieldName !== "billingFrequency"));
    checkCostMissingFrequency();
  }
  const contactNameRef = useRef<HTMLInputElement>(null);
  const contactPhoneRef = useRef<HTMLInputElement>(null);
  const contactEmailRef = useRef<HTMLInputElement>(null);

  // #789, #806 — what's missing for Reminders: an end date, and, on an
  // auto-renewing Contract, a notice period too. Before anything changes, the
  // values the fields start with decide.
  const renewalTypeRef = useRef<HTMLSelectElement>(null);
  const noticePeriodRef = useRef<HTMLInputElement>(null);
  const [missing, setMissing] = useState<{ endDate: boolean; noticePeriod: boolean }>();
  function checkReminderFields() {
    setMissing({
      endDate: !endDateRef.current?.value,
      noticePeriod: lacksNoticePeriod(renewalTypeRef.current?.value, noticePeriodRef.current?.value),
    });
  }
  const needsEndDate = missing?.endDate ?? !(effectiveValues?.endDate ?? toDateInputValue(contract?.endDate));
  const showNoticePeriodNote =
    missing?.noticePeriod ??
    lacksNoticePeriod(
      effectiveValues?.renewalType ?? contract?.renewalType,
      effectiveValues?.noticePeriodDays ?? contract?.noticePeriodDays,
    );
  // With both missing, the notice period's note asks for both.
  const showEndDateNote = needsEndDate && !showNoticePeriodNote;

  function applyExtractedFields(fields: ExtractedFields, source: "byok" | "heuristic" | "llm" | "none") {
    const highlight = isAiExtractionSource(source) ? "ai" : "heuristic";
    applyIfEmpty(titleRef.current, fields.title, highlight);
    applyIfEmpty(providerRef.current, fields.provider, highlight);
    applyIfEmpty(contractNumberRef.current, fields.contractNumber, highlight);
    applyIfEmpty(startDateRef.current, fields.startDate, highlight);
    applyIfEmpty(endDateRef.current, fields.endDate, highlight);
    applyScannedCurrency([costRef.current], fields.currency, defaultCurrency, highlight);
    applyIfEmpty(costRef.current, fields.cost, highlight);
    applyIfEmpty(billingFrequencyRef.current, fields.billingFrequency, highlight);
    applyIfEmpty(contactNameRef.current, fields.contactName, highlight);
    applyIfEmpty(contactPhoneRef.current, fields.contactPhone, highlight);
    applyIfEmpty(contactEmailRef.current, fields.contactEmail, highlight);
    applyIfEmpty(
      categoryRef.current,
      guessContractCategory(providerRef.current?.value, titleRef.current?.value),
      "heuristic",
    );
    setChosenCategory(categoryRef.current?.value);
    checkCostMissingFrequency();
    checkReminderFields();
  }

  async function handleFileChange(file: File | null) {
    if (!file) return;

    setScanning(true);
    setScanMessage(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/documents/extract", { method: "POST", body });
      if (!res.ok) throw new Error("Extraction failed");

      const { fields, source, textUnavailable } = (await res.json()) as {
        fields: ExtractedFields;
        source: "byok" | "heuristic" | "llm" | "none";
        textUnavailable?: boolean;
      };
      const filledCount = countScannedFields(fields);
      if (filledCount > 0) {
        applyExtractedFields(fields, source);
        setExtractionUsed(true);
        setAutoFilled(autoFilledFields(titleRef.current?.form, source === "none" ? "heuristic" : source));
      }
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
      {!contract && (
        <Card className="space-y-2">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Upload size={16} />
            Upload the contract to fill in the form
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

      <fieldset className="space-y-4 rounded-lg border border-border p-4">
        <legend className="px-1 text-sm font-medium text-muted">
          Contract details
        </legend>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Title" htmlFor="title" required>
            <input
              ref={titleRef}
              id="title"
              name="title"
              required
              defaultValue={effectiveValues?.title ?? contract?.title}
              placeholder="e.g. Apartment lease - 12 Main St"
              className={inputClass}
            />
          </Field>

          <Field label="Category" htmlFor="category" required>
            <SelectWrapper>
              <select
                // #361 — a form reset after a failed save restores a select to
                // its first render's value, so remount it with the echoed one.
                key={effectiveValues?.category ?? ""}
                id="category"
                name="category"
                required
                defaultValue={effectiveValues?.category ?? contract?.category ?? defaultCategory ?? ""}
                ref={categoryRef}
                onChange={(e) => {
                  setChosenCategory(e.target.value);
                }}
                className={selectClass}
              >
                <option value="" disabled>
                  Choose a category
                </option>
                {contractCategoryChoices(contract?.category).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </SelectWrapper>
          </Field>

          <Field label="Provider / Company" htmlFor="provider" required>
            <input
              ref={providerRef}
              id="provider"
              name="provider"
              required
              defaultValue={effectiveValues?.provider ?? contract?.provider}
              placeholder="e.g. Allianz, Acme Realty"
              className={inputClass}
            />
          </Field>

          <Field label="End date" htmlFor="endDate">
            <DateInput
              ref={endDateRef}
              id="endDate"
              name="endDate"
              defaultValue={effectiveValues?.endDate ?? toDateInputValue(contract?.endDate)}
              onChange={checkReminderFields}
              aria-describedby={showEndDateNote ? "endDate-note" : undefined}
              className={inputClass}
            />
            {showEndDateNote && <EndDateNote id="endDate-note" />}
          </Field>

          <Field label="Cost" htmlFor="cost">
            <AmountInput
              ref={costRef}
              id="cost"
              name="cost"
              min={0}
              currency={effectiveValues?.currency ?? contract?.currency ?? defaultCurrency}
              defaultValue={effectiveValues?.cost ?? moneyInputValue(contract?.cost, contract?.currency)}
              onChange={handleCostChange}
              className={inputClass}
            />
          </Field>

          <Field label="Currency" htmlFor="currency">
            <CurrencySelect
              name="currency"
              defaultValue={effectiveValues?.currency ?? contract?.currency ?? defaultCurrency}
            />
          </Field>

          <Field
            label="Billing frequency"
            htmlFor="billingFrequency"
            hint={
              costMissingFrequency
                ? NO_BILLING_FREQUENCY_NOTE
                : undefined
            }
          >
            <SelectWrapper>
              <select
                ref={billingFrequencyRef}
                key={effectiveValues?.billingFrequency ?? ""}
                id="billingFrequency"
                name="billingFrequency"
                defaultValue={effectiveValues?.billingFrequency ?? contract?.billingFrequency ?? ""}
                onChange={handleFrequencyChange}
                className={selectClass}
              >
                <option value="">Not set</option>
                {BILLING_FREQUENCIES.map((value) => (
                  <option key={value} value={value}>
                    {billingLabel(value)}
                  </option>
                ))}
              </select>
            </SelectWrapper>
          </Field>

          {contract && (
            <Field label="Status" htmlFor="status">
              <SelectWrapper>
                <select
                  id="status"
                  name="status"
                  defaultValue={effectiveValues?.status ?? contract.status}
                  className={selectClass}
                >
                  <option value="ACTIVE">Active</option>
                  <option value="CANCELLED">Cancelled</option>
                </select>
              </SelectWrapper>
            </Field>
          )}
        </div>
      </fieldset>

      {/* #361 — the fields that drive Reminders and Spend stay above; the rest
          fold away until wanted, and open when they hold anything. */}
      <FormSection
        title="More details"
        hint="Dates, notice period, contacts, notes"
        defaultOpen={hasAnyValue([
          effectiveValues?.contractNumber ?? contract?.contractNumber,
          effectiveValues?.startDate ?? contract?.startDate,
          effectiveValues?.noticePeriodDays ?? contract?.noticePeriodDays,
          (effectiveValues?.renewalType ?? contract?.renewalType ?? "MANUAL_RENEWAL") !== "MANUAL_RENEWAL",
          effectiveValues?.propertyId ?? contract?.propertyId ?? defaultPropertyId,
          effectiveValues?.vehicleId ?? contract?.vehicleId ?? defaultVehicleId,
          effectiveValues?.contactName ?? contract?.contactName,
          effectiveValues?.contactPhone ?? contract?.contactPhone,
          effectiveValues?.contactEmail ?? contract?.contactEmail,
          effectiveValues?.notes ?? contract?.notes,
          effectiveValues ? effectiveValues.isTaxDeductible === "on" : contract?.isTaxDeductible,
        ])}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={numberLabel} htmlFor="contractNumber">
            <input
              ref={contractNumberRef}
              id="contractNumber"
              name="contractNumber"
              defaultValue={effectiveValues?.contractNumber ?? contract?.contractNumber ?? ""}
              className={inputClass}
            />
          </Field>

          <Field label="Start date" htmlFor="startDate">
            <DateInput
              ref={startDateRef}
              id="startDate"
              name="startDate"
              defaultValue={effectiveValues?.startDate ?? toDateInputValue(contract?.startDate)}
              className={inputClass}
            />
          </Field>

          <Field label="Renewal type" htmlFor="renewalType">
            <SelectWrapper>
              <select
                key={effectiveValues?.renewalType ?? ""}
                ref={renewalTypeRef}
                onChange={checkReminderFields}
                id="renewalType"
                name="renewalType"
                defaultValue={effectiveValues?.renewalType ?? contract?.renewalType ?? "MANUAL_RENEWAL"}
                className={selectClass}
              >
                {Object.entries(RENEWAL_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </SelectWrapper>
          </Field>

          <Field label="Notice period (days)" htmlFor="noticePeriodDays">
            <input
              ref={noticePeriodRef}
              id="noticePeriodDays"
              name="noticePeriodDays"
              type="number"
              min={0}
              defaultValue={effectiveValues?.noticePeriodDays ?? contract?.noticePeriodDays ?? ""}
              placeholder="e.g. 30"
              onChange={checkReminderFields}
              aria-describedby={showNoticePeriodNote ? "noticePeriodDays-note" : undefined}
              className={inputClass}
            />
            {showNoticePeriodNote && <NoticePeriodNote id="noticePeriodDays-note" needsEndDate={needsEndDate} />}
          </Field>

          <LinkedToField
            id="linkedTo"
            properties={properties}
            vehicles={vehicles}
            homeEnabled={homeEnabled}
            vehiclesEnabled={vehiclesEnabled}
            recordNoun="contract"
            defaultValue={{
              propertyId: effectiveValues?.propertyId ?? contract?.propertyId ?? defaultPropertyId ?? "",
              vehicleId: effectiveValues?.vehicleId ?? contract?.vehicleId ?? defaultVehicleId ?? "",
            }}
            withHiddenInputs
            selectClassName={selectClass}
            chevron
          />
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Contact name" htmlFor="contactName">
            <input
              ref={contactNameRef}
              id="contactName"
              name="contactName"
              defaultValue={effectiveValues?.contactName ?? contract?.contactName ?? ""}
              className={inputClass}
            />
          </Field>
          <Field label="Contact phone" htmlFor="contactPhone">
            <input
              ref={contactPhoneRef}
              id="contactPhone"
              name="contactPhone"
              defaultValue={effectiveValues?.contactPhone ?? contract?.contactPhone ?? ""}
              className={inputClass}
            />
          </Field>
          <Field label="Contact email" htmlFor="contactEmail">
            <input
              ref={contactEmailRef}
              id="contactEmail"
              name="contactEmail"
              type="email"
              defaultValue={effectiveValues?.contactEmail ?? contract?.contactEmail ?? ""}
              className={inputClass}
            />
          </Field>
        </div>
        <Field label="Notes" htmlFor="notes">
          <textarea
            id="notes"
            name="notes"
            rows={4}
            defaultValue={effectiveValues?.notes ?? contract?.notes ?? ""}
            className={textareaClass}
          />
        </Field>

        <div className="flex items-center gap-2">
          <input
            id="isTaxDeductible"
            name="isTaxDeductible"
            type="checkbox"
            defaultChecked={
              effectiveValues?.isTaxDeductible === "on"
                ? true
                : contract?.isTaxDeductible ?? false
            }
            className="size-4 rounded border-border accent-accent"
          />
          <label htmlFor="isTaxDeductible" className={checkboxLabelClass}>
            Tax deductible
          </label>
        </div>
      </FormSection>

      <FormSection
        title="Reminders"
        hint="Household default unless changed"
        defaultOpen={hasOwnThresholds(
          effectiveValues?.reminderDaysBefore ?? contract?.reminderDaysBefore,
          defaultReminderDays,
        )}
      >
        <ReminderThresholdsField
          defaultValue={effectiveValues?.reminderDaysBefore ?? contract?.reminderDaysBefore ?? ""}
          householdDefault={defaultReminderDays}
          before="the end date or notice deadline"
          srOnlyLegend
        />
      </FormSection>

      {extractionUsed && <ExtractionReviewNote fields={autoFilled} />}
      <input type="hidden" name="extractionUsed" value={extractionUsed ? "1" : "0"} />

      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />

      <FormActions cancelHref={cancelHref}>
        <SubmitButton>
          {pendingOp ? "Save changes" : contract ? "Save changes" : "Add contract"}
        </SubmitButton>
        {extractionUsed && <SaveForLaterButton />}
      </FormActions>
    </form>
  );
}