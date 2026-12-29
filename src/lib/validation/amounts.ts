import { capAmount } from "@/lib/currencies";

/**
 * For a record schema's `.overwrite()`: rounds the named amounts to the
 * record's currency (capAmount). Not for a partial schema, whose currency is
 * the default rather than the saved record's; the update commands do it there.
 */
export function capAmounts(...fields: string[]) {
  return <T extends { currency: string }>(data: T): T => {
    const capped = Object.entries(data)
      .filter(([key]) => fields.includes(key))
      .map(([key, value]) => [key, typeof value === "number" ? capAmount(value, data.currency) : value]);
    return { ...data, ...Object.fromEntries(capped) };
  };
}
