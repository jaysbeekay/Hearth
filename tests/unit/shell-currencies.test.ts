import { describe, expect, it } from "vitest";
import { runPhoneCode } from "../helpers/phoneApp";

// #818: the phone app suggests a common currency from the phone's region.
const { currencyForLocale } = runPhoneCode<{ currencyForLocale: (locale: string | undefined) => string }>("", "currencyForLocale");

describe("the phone app's suggested currency", () => {
  it.each([["en-ZA", "ZAR"], ["en-AU", "AUD"], ["de-AT", "EUR"], ["zh-Hant-HK", "HKD"]])("for %s is %s", (locale, currency) => {
    expect(currencyForLocale(locale)).toBe(currency);
  });

  it.each(["en", "pl-PL", "not a language!", "", undefined])("is none for %s", (locale) => {
    expect(currencyForLocale(locale)).toBe("");
  });
});
