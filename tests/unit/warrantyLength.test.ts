import { describe, expect, it } from "vitest";
import { MAX_WARRANTY_MONTHS, warrantyEndFromLength, warrantyMonths } from "@/lib/warrantyLength";

describe("warrantyEndFromLength (#941)", () => {
  it("counts whole months from the purchase date", () => {
    expect(warrantyEndFromLength("2026-11-14", 12)).toBe("2027-11-14");
    expect(warrantyEndFromLength("2026-11-14", 24)).toBe("2028-11-14");
    expect(warrantyEndFromLength("2026-12-31", 36)).toBe("2029-12-31");
    expect(warrantyEndFromLength("2026-01-15", 60)).toBe("2031-01-15");
  });

  it("ends on the last day of a shorter month", () => {
    expect(warrantyEndFromLength("2026-08-31", 18)).toBe("2028-02-29");
    expect(warrantyEndFromLength("2026-10-31", 4)).toBe("2027-02-28");
    expect(warrantyEndFromLength("2026-05-31", 1)).toBe("2026-06-30");
  });

  it("keeps a leap day only in a leap year", () => {
    expect(warrantyEndFromLength("2028-02-29", 12)).toBe("2029-02-28");
    expect(warrantyEndFromLength("2028-02-29", 48)).toBe("2032-02-29");
  });

  it("offers nothing without a real purchase date", () => {
    expect(warrantyEndFromLength("", 24)).toBeNull();
    expect(warrantyEndFromLength("2026-02-30", 24)).toBeNull();
    expect(warrantyEndFromLength("14/11/2026", 24)).toBeNull();
  });
});

describe("warrantyMonths (#941)", () => {
  it("reads a typed whole number of months", () => {
    expect(warrantyMonths("18")).toBe(18);
    expect(warrantyMonths(" 6 ")).toBe(6);
    expect(warrantyMonths(String(MAX_WARRANTY_MONTHS))).toBe(MAX_WARRANTY_MONTHS);
  });

  it("refuses blanks, zero, fractions and lengths past the limit", () => {
    for (const text of [undefined, "", "0", "1.5", "-12", "abc", String(MAX_WARRANTY_MONTHS + 1)]) {
      expect(warrantyMonths(text)).toBeNull();
    }
  });
});
