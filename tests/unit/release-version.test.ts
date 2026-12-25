import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const workflow = (name: string) => readFileSync(`.github/workflows/${name}`, "utf8");

function release(version: string) {
  const out = execFileSync("bash", ["scripts/release-version.sh", version], { encoding: "utf8", stdio: "pipe" });
  const values = Object.fromEntries(out.trim().split("\n").map((line) => line.split("=")));
  return { ...values, android_code: Number(values.android_code) };
}

describe("release version (#931)", () => {
  it("reads a final version", () => {
    expect(release("0.23.0")).toEqual({ version: "0.23.0", prerelease: "false", android_code: 230099 });
  });

  it("reads a pre-release", () => {
    expect(release("0.23.0-rc.1")).toEqual({ version: "0.23.0-rc.1", prerelease: "true", android_code: 230001 });
  });

  it("gives every release a higher Android version code than the one before", () => {
    const inOrder = [
      "0.23.0-rc.1", "0.23.0-rc.2", "0.23.0-rc.10", "0.23.0-rc.98", "0.23.0",
      "0.23.1-rc.1", "0.23.1", "0.24.0-rc.1", "0.24.0", "0.99.99", "1.0.0-rc.1", "1.0.0",
    ];
    const codes = inOrder.map((version) => release(version).android_code);
    expect(codes).toEqual([...new Set(codes)].sort((a, b) => a - b));
  });

  it("stays above the codes already published and below Google Play's limit", () => {
    // Up to v0.23.0 the code was major*10000 + minor*100 + patch.
    expect(release("0.23.1-rc.1").android_code).toBeGreaterThan(2300);
    expect(release("99.99.99").android_code).toBeLessThanOrEqual(2_100_000_000);
  });

  it.each([
    "", "0.23", "v0.23.0", "0.08.0", "0.100.0", "0.23.100", "100.0.0",
    "0.23.0-rc", "0.23.0-rc.0", "0.23.0-rc.01", "0.23.0-rc.99", "0.23.0-beta.1", "0.23.0-rc.1\nprerelease=false",
  ])("refuses %j", (version) => {
    expect(() => release(version)).toThrow(/Invalid version/);
  });

  it("is what both release workflows use", () => {
    expect(workflow("release.yml")).toContain('scripts/release-version.sh "$VERSION"');
    expect(workflow("release.yml")).toContain("prerelease: ${{ steps.tag.outputs.prerelease == 'true' }}");
    expect(workflow("android-build.yml")).toContain('scripts/release-version.sh "$VERSION"');
  });
});
