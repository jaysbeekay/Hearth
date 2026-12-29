import { beforeEach, describe, expect, it } from "vitest";
import { __clearAllRateLimits, consumeLayeredRateLimit, RATE_LIMITS } from "@/lib/rateLimit";

const START = Date.parse("2026-12-22T09:00:00Z");
const scan = (now: number) => consumeLayeredRateLimit(["documentExtraction", "documentExtractionDaily"], "user-1", now);

describe("the wait after a refused scan (#827)", () => {
  beforeEach(() => __clearAllRateLimits());

  it("is the short limit's when only that is used up", () => {
    for (let i = 0; i < RATE_LIMITS.documentExtraction.limit; i++) expect(scan(START).allowed).toBe(true);
    expect(scan(START)).toMatchObject({ allowed: false, retryAfterSeconds: RATE_LIMITS.documentExtraction.windowMs / 1000 });
  });

  it("is the daily limit's when both are used up", () => {
    for (let i = 0; i < RATE_LIMITS.documentExtractionDaily.limit; i++) scan(START);
    expect(scan(START)).toMatchObject({ allowed: false, retryAfterSeconds: RATE_LIMITS.documentExtractionDaily.windowMs / 1000 });
  });
});
