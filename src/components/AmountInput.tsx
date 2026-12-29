"use client";

import { useEffect, useImperativeHandle, useRef, useState, type ComponentProps } from "react";
import { amountStep } from "@/lib/currencies";

/**
 * A money field that takes as many decimals as its currency has. It follows
 * the form's `currency` select; `currency` is what that starts on, or the
 * record's own where the form has no select.
 */
export function AmountInput({
  currency,
  ref,
  ...props
}: Omit<ComponentProps<"input">, "type" | "step" | "defaultValue"> & {
  currency?: string | null;
  defaultValue?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current as HTMLInputElement);
  const [selected, setSelected] = useState(currency);

  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const follow = () => {
      const select = form.elements.namedItem("currency");
      setSelected(select instanceof HTMLSelectElement ? select.value : currency);
    };
    // A reset event fires before the fields go back to their defaults.
    const followReset = () => setTimeout(follow);
    follow();
    form.addEventListener("change", follow);
    form.addEventListener("reset", followReset);
    return () => {
      form.removeEventListener("change", follow);
      form.removeEventListener("reset", followReset);
    };
  }, [currency]);

  return <input {...props} ref={input} type="number" step={amountStep(selected, props.defaultValue)} />;
}
