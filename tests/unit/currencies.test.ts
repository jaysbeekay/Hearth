// #905 — the currencies every select offers, and how many decimals each has.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CurrencySelect } from "@/components/CurrencySelect";
import { CURRENCY_NAMES, OTHER_CURRENCIES, POPULAR_CURRENCIES, capAmount, currencyDecimals, isOfferedCurrency } from "@/lib/currencies";
import { isCurrencyCode } from "@/lib/currencyCodes";
import { formatCurrency, mixedCurrencyOptions } from "@/lib/utils";
import { phoneBlock, runPhoneCode } from "../helpers/phoneApp";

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
    expect(html).toContain('<option value="KWD" selected="">KWD · Kuwaiti Dinar</option>');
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

const HALVES = [[1.005, "AUD"], [-1.125, "AUD"], [8.165, "AUD"], [-0.5, "JPY"], [1.0005, "KWD"], [0.0000004, "AUD"], [1234.5, "AUD"], [0, "AUD"]] as const;
const ROUNDED = [1.01, -1.13, 8.17, -1, 1.001, 0, 1234.5, 0];

describe("rounding", () => {
  it("saves halves as they're shown, whichever way binary fractions lean", () => {
    expect(HALVES.map(([amount, currency]) => capAmount(amount, currency))).toEqual(ROUNDED);
    for (const [amount, currency] of HALVES) {
      expect(formatCurrency(capAmount(amount, currency), currency)).toBe(formatCurrency(amount, currency));
    }
  });
});

// The phone app uses the same rules (ADR 0010), through functions of its own.
describe("the phone app", () => {
  const phone = runPhoneCode<{
    currencyOptions: (selected: string) => string;
    capAmount: typeof capAmount;
    money: (amount: number, currency: string, locale: string) => string;
  }>(
    `const escapeAttr = String, escapeHtml = String;
    ${phoneBlock(/^function capAmount\([\s\S]*?^function money\([\s\S]*?^\}$/m)}
    ${phoneBlock(/^function currencyOptions\([\s\S]*?^\}$/m)}`,
    "currencyOptions, capAmount, money",
  );

  it("offers the same currencies, and keeps a saved one that isn't in the list", () => {
    const offered = (selected: string) => [...phone.currencyOptions(selected).matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]);
    expect(offered("KWD")).toEqual([...POPULAR_CURRENCIES, ...OTHER_CURRENCIES]);
    expect(offered("HRK")[0]).toBe("HRK");
  });

  it("rounds amounts the same way", () => {
    expect(HALVES.map(([amount, currency]) => phone.capAmount(amount, currency))).toEqual(ROUNDED);
  });

  it("shows amounts with their decimals, as the web does (#948)", () => {
    for (const [amount, currency] of [[1.234, "KWD"], [1.236, "AUD"], [500, "JPY"], [89, "AUD"], [12.5, "USD"]] as const) {
      expect(phone.money(amount, currency, "en-AU")).toBe(formatCurrency(amount, currency, undefined, "en-AU"));
    }
    expect(phone.money(89, "AUD", "en-AU")).toBe("$89.00");
  });
});

describe("mixedCurrencyOptions (#953)", () => {
  it("formats the household currency as every other page does, and other currencies with their code", () => {
    const fmt = (amount: number, currency: string) =>
      formatCurrency(amount, currency, undefined, "en-AU", mixedCurrencyOptions(currency, "AUD"));
    expect(fmt(1716279.17, "AUD")).toBe(formatCurrency(1716279.17, "AUD", undefined, "en-AU"));
    expect(fmt(1716279.17, "AUD")).toBe("$1,716,279.17");
    expect(fmt(12.5, "USD")).toBe("USD\u00a012.50");
  });

  it("keeps a code on the region's own currency when the household uses another", () => {
    expect(formatCurrency(5, "AUD", undefined, "en-AU", mixedCurrencyOptions("AUD", "USD"))).toBe("AUD\u00a05.00");
  });
});
