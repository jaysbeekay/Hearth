"use client";

import { useCallback, useId, useImperativeHandle, useRef, useSyncExternalStore } from "react";
import { AUTO_FILLED_EVENT } from "@/lib/autoFillHighlight";
import { browserWritesDatesLike, cn, formatDate } from "@/lib/utils";
import { addDescribedBy } from "@/lib/describedBy";
import { useDateFormat } from "@/components/DateFormatProvider";
import { useHasMounted } from "@/lib/useHasMounted";

/**
 * The date in the household's format, or nothing if the browser writes it in
 * that order anyway. Only the browser knows, so this renders again once the
 * page has loaded. It is a component of its own so that the field doesn't:
 * React would then drop a date someone had already entered.
 */
function FormattedDate({ id, value }: { id: string; value: string }) {
  const dateFormat = useDateFormat();
  const shown = useHasMounted() && !browserWritesDatesLike(dateFormat);
  return (
    <p id={id} className={shown ? "mt-1 text-xs text-muted" : "hidden"}>
      {shown && formatDate(value, dateFormat)}
    </p>
  );
}

/**
 * A native date field that also shows its value in the household's chosen
 * date format when the browser would write it in another order — see
 * DateFormatProvider for why that's needed.
 *
 * Drop-in for a plain date input: every prop is forwarded, so the
 * name/id/required/className each form already sets keeps working.
 */
export function DateInput({
  ref,
  className,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue"> & {
  value?: string;
  defaultValue?: string;
  // Several forms hold a ref to flag auto-filled values (see
  // lib/autoFillHighlight). React 19 takes ref as an ordinary prop, so it just
  // needs declaring and forwarding.
  ref?: React.Ref<HTMLInputElement>;
}) {
  const hintId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => inputRef.current as HTMLInputElement);

  // Read from the field itself, not from change events: a scan writes to it
  // directly, and React resets it after a save. A controlled field goes by its
  // prop: rendering on the field's value before the form has taken it in would
  // make React put the old value back.
  const initial = props.value ?? props.defaultValue ?? "";
  const subscribe = useCallback((notify: () => void) => {
    const input = inputRef.current;
    const form = input?.form;
    // A form's reset event comes before its fields change.
    const afterReset = () => setTimeout(notify);
    input?.addEventListener("input", notify);
    input?.addEventListener(AUTO_FILLED_EVENT, notify);
    form?.addEventListener("reset", afterReset);
    return () => {
      input?.removeEventListener("input", notify);
      input?.removeEventListener(AUTO_FILLED_EVENT, notify);
      form?.removeEventListener("reset", afterReset);
    };
  }, []);
  const value = useSyncExternalStore(
    subscribe,
    () => props.value ?? inputRef.current?.value ?? initial,
    () => initial,
  );

  return (
    <>
      <div className="group relative" data-empty={value === "" || undefined}>
        {/* Nothing here changes with the value: markAutoFilled adds its own
            classes and description to the field, and React would write over them. */}
        <input
          {...props}
          ref={inputRef}
          type={"date"}
          aria-describedby={addDescribedBy(props["aria-describedby"], hintId)}
          className={cn(className, "pointer-coarse:group-data-empty:text-transparent text-scaled:block")}
        />
        {/* #795 — iOS and Android draw an empty date field blank. */}
        {value === "" && (
          <span
            aria-hidden
            className="pointer-events-none absolute left-3 top-0 hidden h-9 items-center text-base text-muted pointer-coarse:flex text-scaled:right-3 text-scaled:h-full text-scaled:overflow-hidden text-scaled:whitespace-nowrap"
          >
            Choose a date
          </span>
        )}
      </div>
      {value && <FormattedDate id={hintId} value={value} />}
    </>
  );
}
