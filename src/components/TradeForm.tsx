"use client";

import { useActionState, useState, useEffect, useRef } from "react";
import type { TradeModel } from "@/generated/prisma/models";
import type { ActionState } from "@/lib/actions/auth";
import { SubmitButton } from "@/components/SubmitButton";
import { FormActions } from "@/components/FormActions";
import { FormMessage } from "@/components/FormMessage";
import { Field } from "@/components/FormField";
import { TRADE_TYPES, TRADE_TYPE_LABELS } from "@/lib/validation/wealth";
import { SelectWrapper, inputClass, textareaClass, selectClass } from "@/components/SelectWrapper";
import { CurrencySelect } from "@/components/CurrencySelect";
import { FileDropZone } from "@/components/FileDropZone";
import { makeOfflineAwareAction } from "@/lib/offlineQueue";
import { DateInput } from "@/components/DateInput";
import { moneyInputValue } from "@/lib/utils";
import { tapAreaClass } from "@/lib/ui";

function toDateInputValue(date: Date | null | undefined) {
  if (!date) return "";
  return new Date(date).toISOString().slice(0, 10);
}

export function TradeForm({
  action,
  cancelHref,
  trade,
  ticker,
  holdingId,
  defaultCurrency,
  lookUpMarketPrice = true,
}: {
  action: (state: ActionState, formData: FormData) => Promise<ActionState>;
  /** Where Cancel goes: the same place as the page's BackLink. */
  cancelHref: string;
  trade?: TradeModel;
  ticker?: string;
  holdingId?: string;
  defaultCurrency?: string;
  // Off for crypto Holdings: the market-close lookup is Yahoo-only (#404).
  lookUpMarketPrice?: boolean;
}) {
  const offlineAwareAction = makeOfflineAwareAction(
    action,
    () => ({
      label: trade ? `Update trade: ${ticker ?? ""}` : `Add trade: ${ticker ?? ""}`,
      entity: "trade",
      operation: trade ? "update" : "create",
      entityId: trade?.id,
      parentId: trade?.holdingId ?? holdingId,
      baseUpdatedAt: trade?.updatedAt?.toISOString(),
    }),
    { success: "Saved offline. It will sync when you reconnect." },
  );

  const [state, formAction] = useActionState<ActionState, FormData>(offlineAwareAction, null);

  const [selectedDate, setSelectedDate] = useState(
    state?.values?.date ?? toDateInputValue(trade?.date) ?? "",
  );
  const priceHintTicker = lookUpMarketPrice ? ticker : undefined;
  const [marketPrice, setMarketPrice] = useState<number | null>(null);
  // Yahoo's quote currency for the ticker, when known (#404 review): the
  // close is in it, so "Use" sets the Trade's currency to match.
  const [marketCurrency, setMarketCurrency] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [priceHintLoading, setPriceHintLoading] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const priceInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!priceHintTicker || !selectedDate) {
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      setPriceHintLoading(true);
      try {
        const res = await fetch(
          `/api/wealth/price?ticker=${encodeURIComponent(priceHintTicker)}&date=${encodeURIComponent(selectedDate)}`,
        );
        const data = (await res.json()) as { price: number | null; currency?: string | null };
        setMarketPrice(data.price ?? null);
        setMarketCurrency(data.currency ?? null);
      } catch {
        setMarketPrice(null);
        setMarketCurrency(null);
      } finally {
        setPriceHintLoading(false);
      }
    }, 600);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [priceHintTicker, selectedDate]);

  function applyMarketPrice() {
    if (marketPrice == null || !priceInputRef.current) return;
    priceInputRef.current.value = marketPrice.toFixed(4);
    const currencySelect = formRef.current?.elements.namedItem("currency");
    if (marketCurrency && currencySelect instanceof HTMLSelectElement) {
      const listed = Array.from(currencySelect.options).some((o) => o.value === marketCurrency);
      if (listed) currencySelect.value = marketCurrency;
    }
  }

  return (
    <form ref={formRef} action={formAction} className="space-y-4">
      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />

      <div className="grid grid-cols-2 gap-4">
        <Field label="Type" htmlFor="type" required>
          <SelectWrapper>
            <select
              id="type"
              name="type"
              defaultValue={state?.values?.type ?? trade?.type ?? "BUY"}
              className={selectClass}
            >
              {TRADE_TYPES.map((t) => (
                <option key={t} value={t}>{TRADE_TYPE_LABELS[t]}</option>
              ))}
            </select>
          </SelectWrapper>
        </Field>

        <Field label="Trade date" htmlFor="date" required>
          <DateInput
            id="date"
            name="date"
            required
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Field label="Units" htmlFor="units" required>
          <input
            id="units"
            name="units"
            type="number"
            step="any"
            min="0"
            required
            defaultValue={state?.values?.units ?? trade?.units ?? ""}
            placeholder="e.g. 100"
            className={inputClass}
          />
        </Field>

        <Field label="Price per unit" htmlFor="pricePerUnit" required>
          <input
            ref={priceInputRef}
            id="pricePerUnit"
            name="pricePerUnit"
            type="number"
            step="any"
            min="0"
            required
            defaultValue={state?.values?.pricePerUnit ?? trade?.pricePerUnit ?? ""}
            placeholder="e.g. 98.50"
            className={inputClass}
          />
          {priceHintTicker && selectedDate && (
            <div className="flex items-center gap-2 text-xs text-muted">
              {priceHintLoading ? (
                <span>Fetching market price…</span>
              ) : marketPrice != null ? (
                <>
                  <span>Market close {selectedDate}: {marketPrice.toFixed(4)}{marketCurrency ? ` ${marketCurrency}` : ""}</span>
                  <button
                    type="button"
                    onClick={applyMarketPrice}
                    className={`text-accent hover:underline ${tapAreaClass}`}
                  >
                    Use
                  </button>
                </>
              ) : null}
            </div>
          )}
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Field label="Brokerage / fees" htmlFor="fees">
          <input
            id="fees"
            name="fees"
            type="number"
            step="any"
            min="0"
            defaultValue={state?.values?.fees ?? moneyInputValue(trade?.fees, trade?.currency)}
            placeholder="e.g. 9.99"
            className={inputClass}
          />
        </Field>

        <Field label="Currency" htmlFor="currency">
          <CurrencySelect
            name="currency"
            defaultValue={state?.values?.currency ?? trade?.currency ?? defaultCurrency}
          />
        </Field>
      </div>

      <Field label="AUD per 1 unit of trade currency (e.g. 1.53 for USD)" htmlFor="fxRate">
        <input
          id="fxRate"
          name="fxRate"
          type="number"
          step="any"
          min="0"
          defaultValue={state?.values?.fxRate ?? (trade?.fxRate != null ? String(trade.fxRate) : "")}
          placeholder="Leave blank for AUD trades"
          className={inputClass}
        />
      </Field>

      <Field label="Notes" htmlFor="notes">
        <textarea
          id="notes"
          name="notes"
          rows={2}
          defaultValue={state?.values?.notes ?? trade?.notes ?? ""}
          placeholder="Optional notes"
          className={textareaClass}
        />
      </Field>

      <div>
        <p className="block text-sm font-medium mb-1">Attach document (optional)</p>
        <FileDropZone name="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx" />
        <p className="mt-1 text-xs text-muted">PDF, image or Word, up to 15MB</p>
      </div>

      <FormActions cancelHref={cancelHref}>
        <SubmitButton>{trade ? "Save changes" : "Add trade"}</SubmitButton>
      </FormActions>
    </form>
  );
}
