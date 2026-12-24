import { SelectWrapper, selectClass } from "@/components/SelectWrapper";
import { CURRENCY_NAMES } from "@/lib/currencies";
import { OTHER_CURRENCIES, POPULAR_CURRENCIES, isOfferedCurrency } from "@/lib/currencyCodes";

const NAME_BY_CODE: ReadonlyMap<string, string> = new Map(Object.entries(CURRENCY_NAMES));

/** "AUD — Australian Dollar" for a listed code, else the bare code. */
export function currencyLabel(code: string): string {
  const name = NAME_BY_CODE.get(code);
  return name ? `${code} — ${name}` : code;
}

function options(codes: readonly string[]) {
  return codes.map((code) => (
    <option key={code} value={code}>
      {currencyLabel(code)}
    </option>
  ));
}

/**
 * The options of a currency select: the common ones, then the rest. `current`
 * (a stored value) is added when it isn't one of them, so the select never
 * silently shows something else.
 */
export function CurrencyOptions({ current }: { current?: string | null }) {
  return (
    <>
      {current && !isOfferedCurrency(current) && options([current])}
      <optgroup label="Common">{options(POPULAR_CURRENCIES)}</optgroup>
      <optgroup label="All currencies">{options(OTHER_CURRENCIES)}</optgroup>
    </>
  );
}

export function CurrencySelect({
  id,
  name,
  defaultValue,
  required,
}: {
  id?: string;
  name: string;
  defaultValue?: string | null;
  /** Offers "Choose a currency" first, selected when `defaultValue` is "". */
  required?: boolean;
}) {
  return (
    <SelectWrapper>
      <select id={id ?? name} name={name} defaultValue={defaultValue ?? "AUD"} required={required} className={selectClass}>
        {required && (
          <option value="" disabled>
            Choose a currency
          </option>
        )}
        <CurrencyOptions current={defaultValue} />
      </select>
    </SelectWrapper>
  );
}
