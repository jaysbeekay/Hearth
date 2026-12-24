"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import type { VehicleModel } from "@/generated/prisma/models";
import type { ActionState } from "@/lib/actions/auth";
import { SubmitButton } from "@/components/SubmitButton";
import { FormActions } from "@/components/FormActions";
import { ReminderThresholdsField, hasOwnThresholds } from "@/components/ReminderThresholdsField";
import { FormMessage } from "@/components/FormMessage";
import {
  makeOfflineAwareAction,
  getOperationById,
  updateOperationFormValues,
  serializeFormData,
  type QueuedOperation,
} from "@/lib/offlineQueue";
import { Field } from "@/components/FormField";
import { FormSection, hasAnyValue } from "@/components/FormSection";
import { inputClass, textareaClass } from "@/components/SelectWrapper";
import { DateInput } from "@/components/DateInput";
import { bannerClass } from "@/lib/ui";
import type { VehicleDueField } from "@/lib/duePolicy";

function toDateInputValue(date: Date | null | undefined) {
  if (!date) return "";
  return new Date(date).toISOString().slice(0, 10);
}

/** A date a Covering Contract supplies (#456), for the edit form to show read-only. */
export interface FormCover {
  field: "regoExpiry" | "insuranceExpiry";
  contractId: string;
  title: string;
  /** The Contract's end date, already formatted for the viewer. */
  dateLabel: string;
}

// #456 - a Covered date is the Contract's to change. The manual date still
// rides along in a hidden field, so saving the form keeps it for when the
// Contract no longer Covers.
function CoveredDate({ name, label, cover, manual }: { name: string; label: string; cover: FormCover; manual: string }) {
  return (
    <div className="space-y-1 text-sm" role="group" aria-labelledby={`${name}-label`}>
      <span id={`${name}-label`} className="block font-medium">
        {label}
      </span>
      <input type="hidden" name={name} value={manual} />
      <p>{cover.dateLabel}</p>
      <Link href={`/contracts/${cover.contractId}`} className="inline-flex min-h-11 items-center text-xs text-accent hover:underline">
        From {cover.title}
        <span aria-hidden="true">&nbsp;→</span>
      </Link>
    </div>
  );
}

// #936 — what to do on arriving from a dashboard Due action: Hearth books and
// renews nothing, so it says which date to change.
const UPDATE_HINTS: Record<VehicleDueField, string> = {
  regoExpiry: "Renewed the registration? Enter its new expiry date and save.",
  insuranceExpiry: "Renewed the insurance? Enter its new expiry date and save.",
  nextServiceDue: "Had the service done? Enter the next service date and save.",
};

function UpdateHint({ field, cover }: { field: VehicleDueField; cover?: FormCover }) {
  return (
    <p id="update-hint" className={bannerClass("neutral")}>
      {cover ? (
        <>
          This date comes from{" "}
          <Link href={`/contracts/${cover.contractId}`} className="text-accent hover:underline">
            {cover.title}
          </Link>
          . Change it on that contract.
        </>
      ) : (
        UPDATE_HINTS[field]
      )}
    </p>
  );
}

export function VehicleForm({
  action,
  cancelHref,
  defaultReminderDays,
  vehicle,
  covers = [],
  updateField,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  /** Where Cancel goes: the same place as the page's BackLink. */
  cancelHref: string;
  /** #360 — the household's default Reminder thresholds, for the presets. */
  defaultReminderDays: string;
  vehicle?: VehicleModel;
  covers?: FormCover[];
  /** #936 — the one date the person came to change: its field is focused and explained. */
  updateField?: VehicleDueField;
}) {
  const offlineAwareAction = makeOfflineAwareAction(
    action,
    () => ({
      label: vehicle ? `Update vehicle: ${vehicle.label}` : "Add vehicle",
      entity: "vehicle",
      operation: vehicle ? "update" : "create",
      entityId: vehicle?.id,
      baseUpdatedAt: vehicle?.updatedAt?.toISOString(),
    }),
    { success: "Saved offline — will sync when you reconnect." },
  );

  const [state, formAction] = useActionState<ActionState, FormData>(offlineAwareAction, null);
  const regoCover = covers.find((c) => c.field === "regoExpiry");
  const insuranceCover = covers.find((c) => c.field === "insuranceExpiry");
  const updateCover = covers.find((c) => c.field === updateField);
  // The named date field takes focus and points at the hint.
  const updating = (field: VehicleDueField) =>
    field === updateField ? { autoFocus: true, "aria-describedby": "update-hint" } : {};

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
    router.push("/vehicles");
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
          Editing an offline entry that hasn&apos;t synced yet — saving updates it in place.
        </p>
      )}
      {updateField && <UpdateHint field={updateField} cover={updateCover} />}
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Name" htmlFor="label" required>
          <input
            id="label"
            name="label"
            required
            defaultValue={effectiveValues?.label ?? vehicle?.label}
            placeholder="e.g. Family Corolla"
            className={inputClass}
          />
        </Field>

        <Field label="Licence plate" htmlFor="licensePlate">
          <input
            id="licensePlate"
            name="licensePlate"
            defaultValue={effectiveValues?.licensePlate ?? vehicle?.licensePlate ?? ""}
            placeholder="e.g. ABC123"
            className={inputClass}
          />
        </Field>

        {regoCover ? (
          <CoveredDate
            name="regoExpiry"
            label="Registration expires"
            cover={regoCover}
            manual={effectiveValues?.regoExpiry ?? toDateInputValue(vehicle?.regoExpiry)}
          />
        ) : (
          <Field label="Registration expires" htmlFor="regoExpiry">
            <DateInput
              id="regoExpiry"
              name="regoExpiry"
              {...updating("regoExpiry")}
              defaultValue={effectiveValues?.regoExpiry ?? toDateInputValue(vehicle?.regoExpiry)}
              className={inputClass}
            />
          </Field>
        )}

        {insuranceCover ? (
          <CoveredDate
            name="insuranceExpiry"
            label="Insurance expires"
            cover={insuranceCover}
            manual={effectiveValues?.insuranceExpiry ?? toDateInputValue(vehicle?.insuranceExpiry)}
          />
        ) : (
          <Field label="Insurance expires" htmlFor="insuranceExpiry">
            <DateInput
              id="insuranceExpiry"
              name="insuranceExpiry"
              {...updating("insuranceExpiry")}
              defaultValue={
                effectiveValues?.insuranceExpiry ?? toDateInputValue(vehicle?.insuranceExpiry)
              }
              className={inputClass}
            />
          </Field>
        )}

        <Field label="Next service due" htmlFor="nextServiceDue">
          <DateInput
            id="nextServiceDue"
            name="nextServiceDue"
            {...updating("nextServiceDue")}
            defaultValue={
              effectiveValues?.nextServiceDue ?? toDateInputValue(vehicle?.nextServiceDue)
            }
            className={inputClass}
          />
        </Field>
      </div>

      {/* #361 — the three dates that drive Reminders stay above. */}
      <FormSection
        title="More details"
        hint="Make, model, year, VIN, notes"
        defaultOpen={hasAnyValue([
          effectiveValues?.make ?? vehicle?.make,
          effectiveValues?.model ?? vehicle?.model,
          effectiveValues?.year ?? vehicle?.year,
          effectiveValues?.colour ?? vehicle?.colour,
          effectiveValues?.vin ?? vehicle?.vin,
          effectiveValues?.notes ?? vehicle?.notes,
        ])}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Make" htmlFor="make">
            <input
              id="make"
              name="make"
              defaultValue={effectiveValues?.make ?? vehicle?.make ?? ""}
              placeholder="e.g. Toyota"
              className={inputClass}
            />
          </Field>

          <Field label="Model" htmlFor="model">
            <input
              id="model"
              name="model"
              defaultValue={effectiveValues?.model ?? vehicle?.model ?? ""}
              placeholder="e.g. Corolla"
              className={inputClass}
            />
          </Field>

          <Field label="Year" htmlFor="year">
            <input
              id="year"
              name="year"
              type="number"
              min={1886}
              max={2100}
              defaultValue={effectiveValues?.year ?? vehicle?.year ?? ""}
              placeholder="e.g. 2019"
              className={inputClass}
            />
          </Field>

          <Field label="Colour" htmlFor="colour">
            <input
              id="colour"
              name="colour"
              defaultValue={effectiveValues?.colour ?? vehicle?.colour ?? ""}
              placeholder="e.g. White"
              className={inputClass}
            />
          </Field>

          <Field label="VIN" htmlFor="vin">
            <input
              id="vin"
              name="vin"
              defaultValue={effectiveValues?.vin ?? vehicle?.vin ?? ""}
              placeholder="17-character vehicle identifier"
              className={inputClass}
            />
          </Field>
        </div>
        <Field label="Notes" htmlFor="notes">
          <textarea
            id="notes"
            name="notes"
            rows={4}
            defaultValue={effectiveValues?.notes ?? vehicle?.notes ?? ""}
            className={textareaClass}
          />
        </Field>
      </FormSection>

      <FormSection
        title="Reminders"
        hint="Household default unless changed"
        defaultOpen={hasOwnThresholds(
          effectiveValues?.reminderDaysBefore ?? vehicle?.reminderDaysBefore,
          defaultReminderDays,
        )}
      >
        <ReminderThresholdsField
          defaultValue={effectiveValues?.reminderDaysBefore ?? vehicle?.reminderDaysBefore ?? ""}
          householdDefault={defaultReminderDays}
          before="each date"
          srOnlyLegend
        />
      </FormSection>

      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />

      <FormActions cancelHref={cancelHref}>
        <SubmitButton>{pendingOp || vehicle ? "Save changes" : "Add vehicle"}</SubmitButton>
      </FormActions>
    </form>
  );
}