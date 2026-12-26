import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #1020: 13-rate-limiting.spec.ts uses up the sign-in limit of the addresses
// it names, and the limit lasts 15 minutes. A later spec that added a member
// under one of them had that member's sign-in refused, but only on runs quick
// enough to reach it inside the window, so it looked like a flaky test.
// Only addresses written out in the spec files are seen here.

const SPECS_DIR = path.resolve(__dirname, "../../e2e/specs");
const THROTTLE_SPEC = "13-rate-limiting.spec.ts";
const ADDRESS = /[\w.+-]+@e2e\.local/g;

const addressesIn = (file: string) => new Set(readFileSync(path.join(SPECS_DIR, file), "utf8").match(ADDRESS));

describe("the addresses the rate-limiting spec throttles", () => {
  const throttled = [...addressesIn(THROTTLE_SPEC)];

  it("are found, so this check is looking at something", () => {
    expect(throttled).toContain("locked-out@e2e.local");
  });

  it("are used by no other spec", () => {
    const reused = readdirSync(SPECS_DIR)
      .filter((file) => file.endsWith(".spec.ts") && file !== THROTTLE_SPEC)
      .flatMap((file) => throttled.filter((address) => addressesIn(file).has(address)).map((address) => `${file}: ${address}`));
    expect(reused).toEqual([]);
  });
});
