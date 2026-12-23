import { describe, expect, it } from "vitest";
import { householdDayIn } from "../../e2e/dates";

// #869: the UTC date is the wrong day for part of every day outside UTC.
describe("householdDayIn", () => {
  it("counts from the local day just after midnight east of UTC", () => {
    const now = new Date("2026-12-22T22:30:00Z"); // 00:30 on 23 December
    expect(householdDayIn(0, now, "Africa/Johannesburg")).toBe("2026-12-23");
    expect(householdDayIn(10, now, "Africa/Johannesburg")).toBe("2027-01-02");
  });

  it("counts from the local day in the evening west of UTC", () => {
    const now = new Date("2027-01-01T02:00:00Z"); // 18:00 on 31 December
    expect(householdDayIn(0, now, "America/Los_Angeles")).toBe("2026-12-31");
    expect(householdDayIn(-2, now, "America/Los_Angeles")).toBe("2026-12-29");
  });
});
