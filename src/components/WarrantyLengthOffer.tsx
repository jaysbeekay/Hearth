"use client";

import { useId, useState } from "react";
import { useDateFormat } from "@/components/DateFormatProvider";
import { buttonClass, inputClass, mergeClasses } from "@/lib/ui";
import { formatDate } from "@/lib/utils";
import { MAX_WARRANTY_MONTHS, warrantyEndFromLength, warrantyMonths } from "@/lib/warrantyLength";

function monthsText(months: number): string {
  return `${months} ${months === 1 ? "month" : "months"}`;
}

/**
 * #788, #941 — while there's no end date yet, a "Warranty length (months)"
 * field that offers the end date it gives from the purchase date. A scanned
 * length ("24 months") fills it in, but never over a typed one. It is a
 * calculator only: a text field with no name and no constraints, so the
 * length is never saved and the browser never refuses a save over it. The
 * date is only offered: saving counts as reviewing (ADR 0004), so a
 * worked-out date is never filled in for the person.
 */
export function WarrantyLengthOffer({
  purchaseDate,
  endDate,
  months,
  disabled,
  onUse,
}: {
  purchaseDate: string;
  endDate: string;
  months: string | undefined;
  disabled?: boolean;
  onUse: (day: string) => void;
}) {
  const dateFormat = useDateFormat();
  const id = useId();
  const [scanned, setScanned] = useState(months);
  const [typed, setTyped] = useState(months ?? "");
  // Whether the length in the field is the person's own, not a scan's.
  const [edited, setEdited] = useState(false);
  // A scan that lands after the form is open fills in its length, unless
  // the person has typed one of their own.
  if (months !== scanned) {
    setScanned(months);
    if (!edited) setTyped(months ?? "");
  }
  if (endDate) return null;

  const picked = warrantyMonths(typed);
  const day = picked === null ? null : warrantyEndFromLength(purchaseDate, picked);
  const needsPurchaseDate = picked !== null && day === null;
  const unusable = typed.trim() !== "" && picked === null;
  const noteId = needsPurchaseDate || unusable ? `${id}-note` : undefined;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <label htmlFor={`${id}-months`} className="text-xs text-muted">
        Warranty length (months)
      </label>
      <input
        id={`${id}-months`}
        type="text"
        inputMode="numeric"
        value={typed}
        disabled={disabled}
        aria-describedby={noteId}
        onChange={(e) => {
          setTyped(e.target.value);
          // Cleared, the field is free for the next scan again.
          setEdited(e.target.value.trim() !== "");
        }}
        // A calculator, not a form field: Enter here doesn't save the form.
        onKeyDown={(e) => {
          if (e.key === "Enter") e.preventDefault();
        }}
        className={mergeClasses(inputClass, "w-24")}
      />
      {picked !== null && day !== null && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            onUse(day);
          }}
          className={buttonClass("secondary")}
        >
          Use {formatDate(new Date(day), dateFormat)} ({monthsText(picked)} from purchase)
        </button>
      )}
      {noteId && (
        <p id={noteId} className="basis-full text-xs text-muted">
          {unusable
            ? `Enter a whole number of months, up to ${MAX_WARRANTY_MONTHS}.`
            : "Add a purchase date to work out the end date."}
        </p>
      )}
    </div>
  );
}
