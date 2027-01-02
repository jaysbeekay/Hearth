import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #1148 — the parts of "Change server or mode" no browser test reaches. The
// link and the shell are tested in e2e.
const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
const ADDRESS = "hearth-app://choose-server";

const swift = read("ios/App/App/ServerConfigPlugin.swift");
const java = read("android/app/src/main/java/com/hearthapp/app/ServerConfigPlugin.java");
const body = (source: string, start: string) => source.split(start)[1]?.split("\n    }\n")[0];

describe("Change server or mode", () => {
  it("uses the same address in the page and both apps", () => {
    for (const file of [
      "src/components/ChangeServerLink.tsx",
      "ios/App/App/ServerUrlRules.swift",
      "android/app/src/main/java/com/hearthapp/app/ServerUrlRules.java",
    ]) {
      expect(read(file), file).toContain(`"${ADDRESS}"`);
    }
  });

  it("opens nothing until the person says yes in the app's own dialog", () => {
    const iosPrompt = body(swift, "private func confirmChooser()");
    expect(iosPrompt?.split('title: "Continue"')[0]).not.toMatch(/chooserAsked = true|\.load\(/);
    expect(iosPrompt?.split('title: "Continue"')[1]).toMatch(/chooserAsked = true[\s\S]*\.load\(/);
    const androidPrompt = body(java, "private void confirmChooser()");
    expect(androidPrompt?.split('"Continue"')[0]).not.toMatch(/chooserAsked = true|loadUrl\(/);
    expect(androidPrompt?.split('"Continue"')[1]).toMatch(/chooserAsked = true;[\s\S]*loadUrl\(/);
    // Nothing else says the person agreed.
    expect(swift.match(/chooserAsked = true/g)).toHaveLength(1);
    expect(java.match(/chooserAsked = true/g)).toHaveLength(1);
  });

  it("tells only the app's own page, and only that page uses up the request", () => {
    const answers = [
      { method: body(swift, "@objc func takeChooserRequest("), guard: "onBundledPage(call) {" },
      { method: body(java, "public void takeChooserRequest(PluginCall call)"), guard: "onBundledPage(getBridge(), call, () -> {" },
    ];
    for (const { method, guard } of answers) {
      const [before, guarded] = method?.split(guard) ?? [];
      expect(before).not.toMatch(/chooserAsked|resolve/);
      // Up to the guard's own closing brace.
      const inside = guarded?.split("\n        }")[0];
      expect(inside).toMatch(/chooserAsked = false/);
      expect(inside).toContain("call.resolve(");
    }
  });
});
