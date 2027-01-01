import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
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

  it("is checked by every workflow a v* tag starts", () => {
    const onTag = readdirSync(".github/workflows").filter((name) => /^ {4}tags: \["v\*"\]$/m.test(workflow(name)));
    expect(onTag.sort()).toEqual(["android-build.yml", "docker-publish.yml", "ios-testflight.yml", "release.yml"]);
    for (const name of onTag) expect(workflow(name), name).toMatch(/scripts\/release-version\.sh "/);
  });

  it("has the release wait for every other workflow a v* tag starts", () => {
    const onTag = readdirSync(".github/workflows").filter((name) => /^ {4}tags: \["v\*"\]$/m.test(workflow(name)));
    const waitedFor = workflow("release.yml").match(/^ +workflows=\(([^)]*)\)$/m)?.[1].split(" ") ?? [];
    expect(waitedFor.sort()).toEqual(onTag.filter((name) => name !== "release.yml").sort());
  });

  it("uploads to Google Play only from a signed tag build with the key set, and only to internal testing", () => {
    const step = workflow("android-build.yml").match(/- name: Upload AAB to Google Play[\s\S]*?\n\n/)?.[0] ?? "";
    expect(step).toContain("if: ${{ startsWith(github.ref, 'refs/tags/v') && env.HAS_SIGNING == 'true' && env.HAS_PLAY_UPLOAD == 'true' }}");
    expect(workflow("android-build.yml")).toContain("HAS_PLAY_UPLOAD: ${{ startsWith(github.ref, 'refs/tags/v') && secrets.PLAY_SERVICE_ACCOUNT_JSON != '' }}");
    expect(step).toMatch(/uses: r0adkll\/upload-google-play@[0-9a-f]{40} # v/);
    expect(step).toMatch(/^ +tracks: internal$/m);
    expect(step).not.toMatch(/production/);
    const appId = readFileSync("android/app/build.gradle", "utf8").match(/applicationId "([^"]+)"/)?.[1];
    expect(step).toContain(`packageName: ${appId}`);
  });

  it("marks an -rc.N release as a pre-release", () => {
    expect(workflow("release.yml")).toContain("prerelease: ${{ steps.tag.outputs.prerelease == 'true' }}");
  });
});
