import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Capacitor's logging writes what plugins return, including the phone app's
// own records, to Android's system log. The config Capacitor reads from
// capacitor.config.json logs in debug builds only, but one made with
// CapConfig.Builder logs in every build unless told otherwise.

const androidDir = path.join(process.cwd(), "android/app/src/main/java/com/hearthapp/app");

function read(file: string) {
  // Without line comments, so a commented-out call doesn't count.
  return readFileSync(path.join(androidDir, file), "utf8").replace(/^\s*\/\/.*$/gm, "");
}

describe("Android logging", () => {
  it("is on only in debug builds when the app builds its own config", () => {
    const configs = readdirSync(androidDir)
      .filter((file) => file.endsWith(".java"))
      .flatMap((file) => read(file).match(/new CapConfig\.Builder\([\s\S]*?\.create\(\)/g) ?? []);
    expect(configs.length).toBeGreaterThan(0);
    // The only call: a later one would win.
    for (const config of configs) expect(config.match(/\.setLoggingEnabled\([^)]*\)/g)).toEqual([".setLoggingEnabled(debuggable)"]);
    expect(read("MainActivity.java")).toMatch(/boolean\s+debuggable\s*=\s*\(getApplicationInfo\(\)\.flags\s*&\s*ApplicationInfo\.FLAG_DEBUGGABLE\)\s*!=\s*0;/);
  });

  it("isn't turned on for release builds by the shared config", () => {
    const config = readFileSync(path.join(process.cwd(), "capacitor.config.ts"), "utf8");
    expect(config).not.toMatch(/loggingBehavior:\s*["']production["']/);
  });
});
