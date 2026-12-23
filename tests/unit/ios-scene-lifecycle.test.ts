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
  it("declares one window scene, built from the main storyboard by SceneDelegate", () => {
    const manifest = read("Info.plist").split("<key>UIApplicationSceneManifest</key>")[1] ?? "";
    expect(manifest).toMatch(/<key>UIApplicationSupportsMultipleScenes<\/key>\s*<false\/>/);
    expect(manifest).toMatch(/<key>UIWindowSceneSessionRoleApplication<\/key>/);
    expect(manifest).toMatch(/<key>UISceneDelegateClassName<\/key>\s*<string>\$\(PRODUCT_MODULE_NAME\)\.SceneDelegate<\/string>/);
    expect(manifest).toMatch(/<key>UISceneStoryboardFile<\/key>\s*<string>Main<\/string>/);
  });

  it("compiles SceneDelegate.swift into the App target", () => {
    const project = readFileSync(path.join(process.cwd(), "ios/App/App.xcodeproj/project.pbxproj"), "utf8");
    const buildFile = project.match(/(\w{24}) \/\* SceneDelegate\.swift in Sources \*\/ = \{isa = PBXBuildFile/)?.[1];
    const sources = project.match(/isa = PBXSourcesBuildPhase;[\s\S]*?files = \(([\s\S]*?)\);/)?.[1];
    expect(buildFile).toBeDefined();
    expect(sources).toContain(buildFile);
  });

  it("opens Hearth's own view controller, once", () => {
    // The storyboard makes it. A plain CAPBridgeViewController would leave out
    // the app's own plugins, and making one in code too would run two bridges.
    expect(read("Base.lproj/Main.storyboard")).toContain('customClass="MainViewController"');
    expect(withoutComments(read("SceneDelegate.swift"))).not.toMatch(/ViewController\(/);
  });

  it("reloads after a server change without the app delegate's window, which scenes leave empty", () => {
    for (const file of ["MainViewController.swift", "ServerConfigPlugin.swift"]) {
      expect(withoutComments(read(file)), file).not.toMatch(/UIApplication\.shared\.delegate|\bAppDelegate\b/);
    }
    expect(withoutComments(read("MainViewController.swift"))).toContain("window.rootViewController = MainViewController()");
    expect(withoutComments(read("ServerConfigPlugin.swift"))).toMatch(/viewController\?\.view\.window/);
  });
});
