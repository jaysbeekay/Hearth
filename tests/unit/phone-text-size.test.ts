import { describe, expect, it } from "vitest";
import { phoneTextScale } from "@/lib/phoneTextSize";

describe("phoneTextScale (#815)", () => {
  it("is 1 at iOS's default body size", () => {
    expect(phoneTextScale(17)).toBe(1);
  });

  it("follows the body size between the smallest setting and twice the default", () => {
    expect(phoneTextScale(23)).toBeCloseTo(23 / 17, 10);
    expect(phoneTextScale(14)).toBeCloseTo(14 / 17, 10);
    expect(phoneTextScale(34)).toBe(2);
  });

  it("stops at twice the default and at the smallest setting", () => {
    expect(phoneTextScale(53)).toBe(2);
    expect(phoneTextScale(8)).toBeCloseTo(14 / 17, 10);
  });

  it("leaves the text alone when the size can't be read", () => {
    for (const size of [Number.NaN, 0, -3, Number.POSITIVE_INFINITY]) expect(phoneTextScale(size)).toBe(1);
  });
});
