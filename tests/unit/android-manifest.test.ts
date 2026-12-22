import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import config from "../../capacitor.config";

// None of this fails a build when it goes missing: the notifications plugin
// falls back to Android's generic icon, and a plugin's permission is merged
// into the app without a word.

const androidMain = path.join(process.cwd(), "android/app/src/main");

function read(file: string) {
  return readFileSync(path.join(androidMain, file), "utf8");
}

describe("Android notification and launcher icons (#839)", () => {
  // One setting for both modes: neither the standalone shell nor
  // src/lib/nativeReminders.ts names an icon per notification.
  const icon = config.plugins?.LocalNotifications?.smallIcon;

  it("gives notifications Hearth's icon, in the accent colour", () => {
    expect(icon).toBe("ic_stat_hearth");
    expect(existsSync(path.join(androidMain, `res/drawable/${icon}.xml`))).toBe(true);
    expect(read("res/values/colors.xml")).toContain(`<color name="colorAccent">${config.plugins?.LocalNotifications?.iconColor}</color>`);
  });

  it("keeps the notification icon in shrunk release builds", () => {
    expect(read("res/raw/keep.xml")).toContain(`tools:keep="@drawable/${icon}"`);
  });

  it.each(["ic_launcher", "ic_launcher_round"])("gives %s a themed layer", (name) => {
    expect(read(`res/mipmap-anydpi-v26/${name}.xml`)).toContain('<monochrome android:drawable="@drawable/ic_launcher_monochrome"/>');
    expect(existsSync(path.join(androidMain, "res/drawable/ic_launcher_monochrome.xml"))).toBe(true);
  });
});

describe("Android permissions (#840)", () => {
  const manifest = read("AndroidManifest.xml");

  it.each(["SCHEDULE_EXACT_ALARM", "USE_BIOMETRIC", "USE_FINGERPRINT"])("drops %s, which a plugin adds", (permission) => {
    expect(manifest).toContain(`<uses-permission android:name="android.permission.${permission}" tools:node="remove" />`);
  });

  it("leaves biometric unlock off, which would need its permission back", () => {
    const sqlite = config.plugins?.CapacitorSQLite;
    expect(sqlite?.biometricAuth).toBe(false);
    expect(sqlite?.androidBiometric.biometricAuth).toBe(false);
  });

  it("re-arms reminders after an app update, when Android drops exact alarms", () => {
    expect(manifest).toMatch(/LocalNotificationRestoreReceiver"\s+android:exported="false">\s*<intent-filter>\s*<action android:name="android\.intent\.action\.MY_PACKAGE_REPLACED" \/>/);
  });
});
