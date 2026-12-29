import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #835: Apple rejects an upload that uses one of these APIs without giving a
// reason in the privacy manifest.
// https://developer.apple.com/documentation/bundleresources/describing-use-of-required-reason-api

const appDir = path.join(process.cwd(), "ios/App/App");
const manifest = readFileSync(path.join(appDir, "PrivacyInfo.xcprivacy"), "utf8");
const swift = readdirSync(appDir)
  .filter((file) => file.endsWith(".swift"))
  .map((file) => readFileSync(path.join(appDir, file), "utf8"))
  .join("\n");

const CATEGORIES = [
  ["UserDefaults", /\bUserDefaults\b|@AppStorage\b/],
  ["FileTimestamp", /\b(creationDate|modificationDate|contentModificationDateKey|creationDateKey|f?l?stat)\b/],
  ["SystemBootTime", /\b(systemUptime|mach_absolute_time)\b/],
  ["DiskSpace", /\b(volumeAvailableCapacity\w*|volumeTotalCapacity\w*|systemFreeSize|systemSize|statv?fs)\b/],
  ["ActiveKeyboards", /\bactiveInputModes\b/],
] as const;

function reasons(category: string) {
  const entry = manifest.split("<dict>").find((part) => part.includes(`<string>NSPrivacyAccessedAPICategory${category}</string>`));
  return [...(entry ?? "").matchAll(/<string>([0-9A-Z]{4}\.\d)<\/string>/g)].map((match) => match[1]);
}

describe("iOS privacy manifest", () => {
  it("gives a reason for every listed API the app's own code uses", () => {
    const missing = CATEGORIES.filter(([category, uses]) => uses.test(swift) && reasons(category).length === 0);
    expect(missing.map(([category]) => category)).toEqual([]);
  });

  // CA92.1: only this app reads what it stores. An app group would need 1C8F.1.
  it("says UserDefaults holds data only the app itself reads", () => {
    expect(swift).toContain("UserDefaults.standard");
    expect(swift).not.toMatch(/UserDefaults\(suiteName:/);
    expect(reasons("UserDefaults")).toEqual(["CA92.1"]);
  });
});
