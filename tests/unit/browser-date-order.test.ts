import { describe, expect, it } from "vitest";
import { browserWritesDatesLike } from "@/lib/utils";

// #795 — a date field shows the date again underneath only when the browser
// writes dates in another order than the household's date format.
describe("browserWritesDatesLike", () => {
  it.each([
    ["DD/MM/YYYY", "en-AU", true],
    ["DD/MM/YYYY", "de-DE", true],
    ["DD/MM/YYYY", "en-US", false],
    ["MM/DD/YYYY", "en-US", true],
    ["MM/DD/YYYY", "en-GB", false],
    ["YYYY-MM-DD", "sv-SE", true],
    ["YYYY-MM-DD", "en-US", false],
  ] as const)("%s in %s: %s", (dateFormat, locale, same) => {
    expect(browserWritesDatesLike(dateFormat, locale)).toBe(same);
  });
});
