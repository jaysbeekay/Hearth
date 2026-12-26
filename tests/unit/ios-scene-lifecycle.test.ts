import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #823: an iOS app built with Xcode 27 quits at launch on iOS 27 unless it
// uses the UIScene life cycle. The iOS check workflow only compiles the app,
// which passes without it, so the pieces are checked here.

const appDir = path.join(process.cwd(), "ios/App/App");
const read = (file: string) => readFileSync(path.join(appDir, file), "utf8");
const withoutComments = (source: string) => source.replace(/\/\/.*$/gm, "");

describe("iOS scene life cycle", () => {
  // Capacitor 9: a SwiftUI App struct makes the one window scene, so the
  // manifest names no storyboard or delegate. The app delegate names the
  // scene delegate instead.
  it("declares one window scene, made by the SwiftUI app", () => {
    const manifest = read("Info.plist").split("<key>UIApplicationSceneManifest</key>")[1] ?? "";
    expect(manifest).toMatch(/<key>UIApplicationSupportsMultipleScenes<\/key>\s*<false\/>/);
    expect(read("Info.plist")).not.toMatch(/UISceneStoryboardFile|UIMainStoryboardFile/);
    expect(withoutComments(read("App.swift"))).toMatch(/@main\s+struct \w+: App \{/);
    expect(withoutComments(read("App.swift"))).toContain("@UIApplicationDelegateAdaptor(AppDelegate.self)");
    expect(withoutComments(read("AppDelegate.swift"))).not.toMatch(/@main|@UIApplicationMain/);
    expect(withoutComments(read("AppDelegate.swift"))).toContain("configuration.delegateClass = SceneDelegate.self");
  });

  it("compiles the entry point files into the App target", () => {
    const project = readFileSync(path.join(process.cwd(), "ios/App/App.xcodeproj/project.pbxproj"), "utf8");
    const sources = project.match(/isa = PBXSourcesBuildPhase;[\s\S]*?files = \(([\s\S]*?)\);/)?.[1];
    for (const file of ["App.swift", "CapacitorView.swift", "SceneDelegate.swift", "AppDelegate.swift"]) {
      const buildFile = project.match(new RegExp(`(\\w{24}) /\\* ${file.replace(".", "\\.")} in Sources \\*/ = \\{isa = PBXBuildFile`))?.[1];
      expect(buildFile, file).toBeDefined();
      expect(sources, file).toContain(buildFile);
    }
    expect(project).not.toContain("Main.storyboard");
  });

  it("opens Hearth's own view controller, once", () => {
    // CapacitorView makes it. A plain CAPBridgeViewController would leave out
    // the app's own plugins, and making one elsewhere too would run two bridges.
    expect(withoutComments(read("CapacitorView.swift"))).toMatch(/makeUIViewController[^}]*\{\s*MainViewController\(\)\s*\}/);
    expect(withoutComments(read("CapacitorView.swift"))).not.toContain("CAPBridgeViewController()");
    for (const file of ["App.swift", "SceneDelegate.swift", "AppDelegate.swift", "MainViewController.swift"]) {
      expect(withoutComments(read(file)), file).not.toMatch(/ViewController\(\)/);
    }
  });

  it("reloads after a server change by having SwiftUI build a new bridge", () => {
    for (const file of ["MainViewController.swift", "ServerConfigPlugin.swift"]) {
      expect(withoutComments(read(file)), file).not.toMatch(/UIApplication\.shared\.delegate|\bAppDelegate\b|rootViewController/);
    }
    expect(withoutComments(read("MainViewController.swift"))).toContain("BridgeReload.shared.generation += 1");
    expect(withoutComments(read("CapacitorView.swift"))).toMatch(/CapacitorView\(\)\.id\(bridgeReload\.generation\)/);
    expect(withoutComments(read("App.swift"))).toMatch(/WindowGroup \{\s+BridgeView\(\)/);
  });
});
