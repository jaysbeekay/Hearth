"use client";

import { useActionState, useRef, useState } from "react";
import { Upload } from "lucide-react";
import type { TripSegmentModel } from "@/generated/prisma/models";
import type { ActionState } from "@/lib/actions/auth";
import { SubmitButton } from "@/components/SubmitButton";
import { FormActions } from "@/components/FormActions";
import { FormMessage } from "@/components/FormMessage";
import { Field } from "@/components/FormField";
import { TRIP_SEGMENT_TYPES } from "@/lib/validation/travel";
import { TRIP_SEGMENT_TYPE_LABELS, moneyInputValue } from "@/lib/utils";
import { SelectWrapper, inputClass, textareaClass, selectClass } from "@/components/SelectWrapper";
import { CurrencySelect } from "@/components/CurrencySelect";
import { FileDropZone } from "@/components/FileDropZone";
import { applyIfEmpty, applyScannedCurrency, markAutoFilled, extractionMessage } from "@/lib/autoFillHighlight";
import { countScannedFields } from "@/lib/documents/scannedCurrency";
import { makeOfflineAwareAction } from "@/lib/offlineQueue";
import { DateInput } from "@/components/DateInput";
import { Card } from "@/components/ui/Card";
import { AmountInput } from "@/components/AmountInput";

type SegmentType = (typeof TRIP_SEGMENT_TYPES)[number];

function toDateInputValue(date: Date | null | undefined) {
  if (!date) return "";
  return new Date(date).toISOString().slice(0, 10);
}

type ExtractedFields = Partial<
  Record<
    | "type"
    | "title"
    | "provider"
    | "confirmationCode"
    | "startDate"
    | "endDate"
    | "location"
    | "cost"
    | "flightNumber"
    | "departureIata"
    | "arrivalIata"
    | "currency",
    string
  >
>;

export function TripSegmentForm({
  action,
  cancelHref,
  segment,
  tripId,
  defaultCurrency,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  /** Where Cancel goes: the same place as the page's BackLink. */
  cancelHref: string;
  segment?: TripSegmentModel;
  tripId?: string;
  defaultCurrency?: string;
}) {
  const [scanning, setScanning] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);

  const [selectedType, setSelectedType] = useState<SegmentType>(
    segment?.type ?? TRIP_SEGMENT_TYPES[0],
  );

  const offlineAwareAction = makeOfflineAwareAction(
    action,
    () => ({
      label: segment ? `Update segment: ${segment.title}` : "Add trip segment",
      entity: "tripSegment",
      operation: segment ? "update" : "create",
      entityId: segment?.id,
      parentId: segment?.tripId ?? tripId,
      baseUpdatedAt: segment?.updatedAt?.toISOString(),
    }),
    { success: "Saved offline. It will sync when you reconnect." },
  );

  const [state, formAction] = useActionState<ActionState, FormData>(offlineAwareAction, null);

  const typeRef = useRef<HTMLSelectElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const providerRef = useRef<HTMLInputElement>(null);
  const confirmationCodeRef = useRef<HTMLInputElement>(null);
  const startDateRef = useRef<HTMLInputElement>(null);
  const endDateRef = useRef<HTMLInputElement>(null);
  const locationRef = useRef<HTMLInputElement>(null);
  const costRef = useRef<HTMLInputElement>(null);
  const flightNumberRef = useRef<HTMLInputElement>(null);
  const departureIataRef = useRef<HTMLInputElement>(null);
  const arrivalIataRef = useRef<HTMLInputElement>(null);

  function applyExtractedFields(fields: ExtractedFields) {
    // type has no "unset" option, so it's always overwritten by design —
    // there's no empty state to guard.
    if (fields.type && typeRef.current) {
      typeRef.current.value = fields.type;
      setSelectedType(fields.type as SegmentType);
      markAutoFilled(typeRef.current);
    }
    applyIfEmpty(titleRef.current, fields.title);
    applyIfEmpty(providerRef.current, fields.provider);
    applyIfEmpty(confirmationCodeRef.current, fields.confirmationCode);
    applyIfEmpty(startDateRef.current, fields.startDate);
    applyIfEmpty(endDateRef.current, fields.endDate);
    applyIfEmpty(locationRef.current, fields.location);
    applyScannedCurrency([costRef.current], fields.currency, defaultCurrency);
    applyIfEmpty(costRef.current, fields.cost);
    applyIfEmpty(flightNumberRef.current, fields.flightNumber);
    applyIfEmpty(departureIataRef.current, fields.departureIata);
    applyIfEmpty(arrivalIataRef.current, fields.arrivalIata);
  }

  async function handleFileChange(file: File | null) {
    if (!file) return;

    setScanning(true);
    setScanMessage(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/travel/extract", { method: "POST", body });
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
      {!segment && (
        <Card className="space-y-2">
          <p className="flex items-center gap-2 text-sm font-medium">
            <Upload size={16} />
            Save time: upload a document and Hearth fills in the details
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
        <Field label="Type" htmlFor="type">
          <SelectWrapper>
            <select
              ref={typeRef}
              id="type"
              name="type"
              defaultValue={selectedType}
              onChange={(e) => setSelectedType(e.target.value as SegmentType)}
              className={selectClass}
            >
              {TRIP_SEGMENT_TYPES.map((value) => (
                <option key={value} value={value}>
                  {TRIP_SEGMENT_TYPE_LABELS[value]}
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
            defaultValue={state?.values?.title ?? segment?.title}
            placeholder="e.g. QF12 Sydney to Tokyo"
            className={inputClass}
          />
        </Field>

        <Field label="Provider" htmlFor="provider">
          <input
            ref={providerRef}
            id="provider"
            name="provider"
            defaultValue={state?.values?.provider ?? segment?.provider ?? ""}
            placeholder="e.g. Qantas, Hilton"
            className={inputClass}
          />
        </Field>

        <Field label="Confirmation code" htmlFor="confirmationCode">
          <input
            ref={confirmationCodeRef}
            id="confirmationCode"
            name="confirmationCode"
            defaultValue={state?.values?.confirmationCode ?? segment?.confirmationCode ?? ""}
            className={inputClass}
          />
        </Field>

        <Field label="Start date" htmlFor="startDate">
          <DateInput
            ref={startDateRef}
            id="startDate"
            name="startDate"
            defaultValue={state?.values?.startDate ?? toDateInputValue(segment?.startDate)}
            className={inputClass}
          />
        </Field>

        <Field label="End date" htmlFor="endDate">
          <DateInput
            ref={endDateRef}
            id="endDate"
            name="endDate"
            defaultValue={state?.values?.endDate ?? toDateInputValue(segment?.endDate)}
            className={inputClass}
          />
        </Field>

        <Field label="Location" htmlFor="location">
          <input
            ref={locationRef}
            id="location"
            name="location"
            defaultValue={state?.values?.location ?? segment?.location ?? ""}
            placeholder="e.g. Narita International Airport"
            className={inputClass}
          />
        </Field>

        <Field label="Cost" htmlFor="cost">
          <AmountInput
            ref={costRef}
            id="cost"
            name="cost"
            min={0}
            currency={state?.values?.currency ?? segment?.currency ?? defaultCurrency}
            defaultValue={state?.values?.cost ?? moneyInputValue(segment?.cost, segment?.currency)}
            className={inputClass}
          />
        </Field>

        <Field label="Currency" htmlFor="currency">
          <CurrencySelect
            name="currency"
            defaultValue={state?.values?.currency ?? segment?.currency ?? defaultCurrency}
          />
        </Field>

        {selectedType === "FLIGHT" && (
          <>
            <Field label="Flight number" htmlFor="flightNumber">
              <input
                ref={flightNumberRef}
                id="flightNumber"
                name="flightNumber"
                defaultValue={state?.values?.flightNumber ?? segment?.flightNumber ?? ""}
                placeholder="e.g. QF12"
                className={inputClass}
              />
            </Field>

            <Field label="Departure airport (IATA)" htmlFor="departureIata">
              <input
                ref={departureIataRef}
                id="departureIata"
                name="departureIata"
                defaultValue={state?.values?.departureIata ?? segment?.departureIata ?? ""}
                placeholder="e.g. SYD"
                maxLength={4}
                className={inputClass}
              />
            </Field>

            <Field label="Arrival airport (IATA)" htmlFor="arrivalIata">
              <input
                ref={arrivalIataRef}
                id="arrivalIata"
                name="arrivalIata"
                defaultValue={state?.values?.arrivalIata ?? segment?.arrivalIata ?? ""}
                placeholder="e.g. NRT"
                maxLength={4}
                className={inputClass}
              />
            </Field>
          </>
        )}
      </div>

      <Field label="Notes" htmlFor="notes">
        <textarea
          id="notes"
          name="notes"
          rows={4}
          defaultValue={state?.values?.notes ?? segment?.notes ?? ""}
          className={textareaClass}
        />
      </Field>

      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />

      <FormActions cancelHref={cancelHref}>
        <SubmitButton>{segment ? "Save changes" : "Add segment"}</SubmitButton>
      </FormActions>
    </form>
  );
}