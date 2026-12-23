import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #542 — the parts of the Siri "What's due" answer that only a device can
// enforce. Behaviour is tested in e2e/standalone/due-summary.spec.ts and
// tests/ios/DueSummaryChecks.swift; this keeps the protections from being
// dropped unnoticed.
const source = (file: string) => readFileSync(path.join(process.cwd(), "ios/App/App", file), "utf8");

function block(text: string, start: string) {
  const from = text.indexOf(start);
  expect(from, `${start} not found`).toBeGreaterThan(-1);
  return text.slice(from, text.indexOf("\n}\n", from));
}

describe("Siri due summary on iOS", () => {
  it("answers only on an unlocked phone, without opening the app", () => {
    const intent = block(source("HearthIntents.swift"), "struct CheckWhatsDueIntent");
    expect(intent).toContain("authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication");
    expect(intent).toContain("openAppWhenRun = false");
  });

  it("keeps the file encrypted while the phone is locked, and out of backups", () => {
    const store = source("DueSummary.swift");
    expect(store).toContain("#else\n    private static let writeOptions: Data.WritingOptions = [.atomic, .completeFileProtection]");
    expect(store).toContain("options: writeOptions)");
    expect(store).toContain("isExcludedFromBackup = true");
  });

  it("lets only the app's own pages set or clear it", () => {
    const plugin = source("IntentsPlugin.swift");
    for (const method of ["setDueSummary", "clearDueSummary"]) {
      const body = plugin.slice(plugin.indexOf(`@objc func ${method}(`));
      expect(body.slice(0, body.indexOf("\n    }\n"))).toContain("onBundledPage(call) {");
    }
  });
});
