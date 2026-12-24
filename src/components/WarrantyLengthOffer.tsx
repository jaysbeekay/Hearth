"use client";

import { useId, useState } from "react";
import { useDateFormat } from "@/components/DateFormatProvider";
import { buttonClass, inputClass, mergeClasses } from "@/lib/ui";
import { formatDate } from "@/lib/utils";
import { warrantyEndFromLength, warrantyMonths } from "@/lib/warrantyLength";

function monthsText(months: number): string {
  return `${months} ${months === 1 ? "month" : "months"}`;
}

/**
 * #788, #941 — while there's no end date yet, a "Warranty length (months)"
 * field that offers the end date it gives from the purchase date. A scanned
 * length ("24 months") starts it filled in. It is a calculator only: the field
 * has no name and no min or max, so the length is never saved and can't block
 * saving. The date is only offered: saving counts as reviewing (ADR 0004), so
 * a worked-out date is never filled in for the person.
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
  // A scan that lands after the form is open fills in its length.
  if (months !== scanned) {
    setScanned(months);
    setTyped(months ?? "");
  }
  if (endDate) return null;

  const picked = warrantyMonths(typed);
  const day = picked === null ? null : warrantyEndFromLength(purchaseDate, picked);
  const needsPurchaseDate = picked !== null && day === null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <label htmlFor={`${id}-months`} className="text-xs text-muted">
        Warranty length (months)
      </label>
      <input
        id={`${id}-months`}
        type="number"
        inputMode="numeric"
        value={typed}
        disabled={disabled}
        aria-describedby={needsPurchaseDate ? `${id}-note` : undefined}
        onChange={(e) => {
          setTyped(e.target.value);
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
      {needsPurchaseDate && (
        <p id={`${id}-note`} className="basis-full text-xs text-muted">
          Add a purchase date to work out the end date.
        </p>
      )}
    </div>
  );
}
