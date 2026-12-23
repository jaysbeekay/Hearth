"use client";

import { useDateFormat } from "@/components/DateFormatProvider";
import { addMonths } from "@/lib/contractTerms";
import { buttonClass } from "@/lib/ui";
import { formatDate } from "@/lib/utils";

/**
 * #788 — offers the end date a scanned warranty length gives ("24 months"),
 * while there's a purchase date to count from and no end date yet. It's only
 * offered: saving counts as reviewing (ADR 0004), so a worked-out date is
 * never filled in for the person.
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
  if (!months || endDate || !/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) return null;
  const day = addMonths(purchaseDate, Number(months));
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        onUse(day);
      }}
      className={buttonClass("secondary", {}, "mt-1")}
    >
      Use {formatDate(new Date(day), dateFormat)} ({months} {months === "1" ? "month" : "months"} from purchase)
    </button>
  );
}
