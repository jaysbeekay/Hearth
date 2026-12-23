// #905 — the currencies every select offers, and how many decimals each has.
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CurrencySelect } from "@/components/CurrencySelect";
import { CURRENCY_NAMES, OTHER_CURRENCIES, POPULAR_CURRENCIES, currencyDecimals, isOfferedCurrency } from "@/lib/currencies";
import { isCurrencyCode } from "@/lib/currencyCodes";
import { formatCurrency } from "@/lib/utils";

const codes = Object.keys(CURRENCY_NAMES);

describe("the offered currencies", () => {
  it("lists each once, common ones first", () => {
    expect(codes).toHaveLength(154);
    expect([...POPULAR_CURRENCIES, ...OTHER_CURRENCIES].sort()).toEqual([...codes].sort());
    expect(POPULAR_CURRENCIES[0]).toBe("AUD");
  });

  it("leaves out retired currencies, funds, metals and test codes", () => {
    for (const code of ["HRK", "BGN", "ANG", "ZWL", "SLL", "CUC", "XDR", "XSU", "XAU", "XAG", "XTS", "XXX", "CLF", "USN"]) {
      expect(isOfferedCurrency(code), code).toBe(false);
    }
  });

  it("refuses an unknown code and anything that isn't one", () => {
    for (const code of ["XYZ", "aud", "", "constructor", null, undefined]) expect(isOfferedCurrency(code)).toBe(false);
  });

  it("offers only codes the rest of the app accepts", () => {
    expect(codes.filter((code) => !isCurrencyCode(code))).toEqual([]);
    expect(isCurrencyCode("HRK")).toBe(true);
    expect(isCurrencyCode("XYZ")).toBe(false);
  });
});

describe("CurrencySelect", () => {
  const values = (defaultValue?: string) => {
    const html = renderToStaticMarkup(createElement(CurrencySelect, { name: "currency", defaultValue }));
    return { html, values: [...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]) };
  };

  it("offers the full list in two groups", () => {
    const { html, values: offered } = values("KWD");
    expect(offered).toEqual([...POPULAR_CURRENCIES, ...OTHER_CURRENCIES]);
    expect(html).toContain('<optgroup label="Common">');
    expect(html).toContain('<optgroup label="All currencies">');
    expect(html).toContain('<option value="KWD" selected="">KWD — Kuwaiti Dinar</option>');
  });

  it("keeps a saved currency that isn't in the list", () => {
    const { html, values: offered } = values("HRK");
    expect(offered[0]).toBe("HRK");
    expect(html).toContain('<option value="HRK" selected="">HRK</option>');
  });
});

describe("decimals", () => {
  it("follows ISO 4217", () => {
    expect(["AUD", "HUF", "JPY", "ISK", "KWD", "TND", "kwd", "not-a-code", null].map(currencyDecimals)).toEqual([2, 2, 0, 0, 3, 3, 3, 2, 2]);
  });

  it("shows amounts with them, whatever the runtime's own table says", () => {
    const shown = (amount: number, currency: string) => formatCurrency(amount, currency, undefined, "en-AU", { showCode: true }).replace(/\u00a0/g, " ");
    expect(shown(1234.567, "KWD")).toBe("KWD 1,234.567");
    expect(shown(12500, "JPY")).toBe("JPY 12,500");
    expect(shown(1234.5, "HUF")).toBe("HUF 1,234.50");
    expect(shown(1234.5, "AUD")).toBe("AUD 1,234.50");
  });
});

// The phone app has no build step, so it carries its own copy of the list.
describe("the phone app's copy", () => {
  const source = readFileSync(path.join(__dirname, "../../ios-shell/www/app.js"), "utf8");
  const block = /const CURRENCY_NAMES = \{[\s\S]*?\nfunction money\([\s\S]*?\n\}/.exec(source)?.[0];
  if (!block) throw new Error("currency block not found in ios-shell/www/app.js");
  const phone = new Function(`${block}; return { CURRENCY_NAMES, POPULAR_CURRENCIES, currencyDecimals, money };`)();

  it("offers the same currencies, with the same decimals", () => {
    expect(phone.CURRENCY_NAMES).toEqual(CURRENCY_NAMES);
    expect(phone.POPULAR_CURRENCIES).toEqual([...POPULAR_CURRENCIES]);
    expect(codes.map(phone.currencyDecimals)).toEqual(codes.map(currencyDecimals));
  });

  it("shows amounts with their decimals", () => {
    expect(phone.money(1.234, "KWD")).toBe("KWD 1.234");
    expect(phone.money(1.236, "AUD")).toBe("AUD 1.24");
    expect(phone.money(500, "JPY")).toBe("JPY 500");
  });
});
