import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The parts of the app lock (#841) that no browser test reaches: its screens
// and timing are tested in e2e/standalone/app-lock.spec.ts.

const iosDir = path.join(process.cwd(), "ios/App/App");
const androidMain = path.join(process.cwd(), "android/app/src/main");
const androidDir = path.join(androidMain, "java/com/hearthapp/app");

function read(file: string) {
  return readFileSync(file, "utf8");
}

describe("app lock native code", () => {
  // #841 — the app lock is for the app's own pages: a server's page must not
  // be able to turn it off or take the cover away.
  it("answers app lock calls only from the app's own pages", () => {
    const swift = read(path.join(iosDir, "AppLockPlugin.swift"));
    const java = read(path.join(androidDir, "AppLockPlugin.java"));
    for (const method of ["getStatus", "setEnabled", "unlock", "setActive", "uncover"]) {
      expect(swift.split(`@objc func ${method}(`)[1]?.split("\n    }\n")[0], `iOS ${method}`).toContain("onBundledPage(call) {");
      expect(java.split(`public void ${method}(PluginCall call)`)[1]?.split("\n    }\n")[0], `Android ${method}`).toContain("onAppPage(call, () ->");
    }
    expect(java).toContain("ServerConfigPlugin.onBundledPage(getBridge(), call, action);");
    // Only Face ID or a fingerprint would shut out anyone without one.
    expect(swift).toContain("evaluatePolicy(.deviceOwnerAuthentication,");
    expect(java).toContain("Authenticators.BIOMETRIC_WEAK | Authenticators.DEVICE_CREDENTIAL");
    // iOS ends an app that asks for Face ID without this text.
    expect(read(path.join(iosDir, "Info.plist"))).toContain("<key>NSFaceIDUsageDescription</key>");
  });

  // DueSummaryChecks.swift covers what Siri answers; this is the wiring.
  it("keeps records out of Siri's answer while app lock is on", () => {
    expect(read(path.join(iosDir, "HearthIntents.swift"))).toContain("lockSetting: AppLockPlugin.setting)");
    const setEnabled = read(path.join(iosDir, "AppLockPlugin.swift")).split("@objc func setEnabled(")[1].split("\n    }\n")[0];
    expect(setEnabled).toContain("if enabled, (try? DueSummary.clear(in: DueSummary.appFolder)) == nil {");
    const save = read(path.join(iosDir, "IntentsPlugin.swift")).split("@objc func setDueSummary(")[1].split("\n    }\n")[0];
    expect(save.indexOf("guard !AppLockPlugin.isOn else {")).toBeGreaterThan(-1);
    expect(save.indexOf("guard !AppLockPlugin.isOn else {")).toBeLessThan(save.indexOf("DueSummary.save("));
  });

  // The libraries that add these can stop, and a tools:node="remove" for them
  // still builds. Either way the check would then fail on every phone, and
  // app lock could never be turned on. USE_FINGERPRINT is for Android 8.1 and
  // older.
  it.each(["USE_BIOMETRIC", "USE_FINGERPRINT"])("asks for %s, and nothing removes it", (permission) => {
    const lines = read(path.join(androidMain, "AndroidManifest.xml")).match(new RegExp(`<uses-permission[^>]*"android\\.permission\\.${permission}"[^>]*>`, "g"));
    expect(lines).toEqual([`<uses-permission android:name="android.permission.${permission}" />`]);
  });
});
