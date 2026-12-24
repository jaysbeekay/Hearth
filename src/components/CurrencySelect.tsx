import { SelectWrapper, selectClass } from "@/components/SelectWrapper";
import { POPULAR_CURRENCIES } from "@/lib/currencyCodes";

const CURRENCY_LABELS: Record<string, string> = {
  AUD: "AUD — Australian Dollar",
  USD: "USD — US Dollar",
  EUR: "EUR — Euro",
  GBP: "GBP — British Pound",
  CAD: "CAD — Canadian Dollar",
  NZD: "NZD — New Zealand Dollar",
  JPY: "JPY — Japanese Yen",
  CHF: "CHF — Swiss Franc",
  CNY: "CNY — Chinese Yuan",
  HKD: "HKD — Hong Kong Dollar",
  SGD: "SGD — Singapore Dollar",
  INR: "INR — Indian Rupee",
  MXN: "MXN — Mexican Peso",
  BRL: "BRL — Brazilian Real",
  ZAR: "ZAR — South African Rand",
  SEK: "SEK — Swedish Krona",
  NOK: "NOK — Norwegian Krone",
  DKK: "DKK — Danish Krone",
  KRW: "KRW — South Korean Won",
  THB: "THB — Thai Baht",
};

/** "AUD — Australian Dollar" for a listed code, else the bare code. */
export function currencyLabel(code: string): string {
  return CURRENCY_LABELS[code] ?? code;
}

/** The offered codes, with `current` first when it isn't one of them, so it isn't changed unseen. */
export function currencyOptions(current?: string | null): string[] {
  const codes: string[] = [...POPULAR_CURRENCIES];
  return !current || codes.includes(current) ? codes : [current, ...codes];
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
        {currencyOptions(defaultValue).map((code) => (
          <option key={code} value={code}>
            {currencyLabel(code)}
          </option>
        ))}
      </select>
    </SelectWrapper>
  );
}
