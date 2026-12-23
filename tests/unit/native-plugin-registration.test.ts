import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The mobile shell's own native plugins live in the app targets, not in npm
// packages, so Capacitor doesn't register them: MainViewController.swift and
// MainActivity.java must. A plugin that is left out still compiles, and the
// shell treats a missing plugin as "not available", so the feature just
// disappears. This catches that, including a merge that keeps only one side
// of two plugin registrations.

const root = process.cwd();
const iosDir = path.join(root, "ios/App/App");
const androidDir = path.join(root, "android/app/src/main/java/com/hearthapp/app");

function read(file: string) {
  return readFileSync(file, "utf8");
}

function iosPlugins() {
  return readdirSync(iosDir)
    .filter((file) => file.endsWith(".swift"))
    .flatMap((file) => [...read(path.join(iosDir, file)).matchAll(/class\s+(\w+)\s*:\s*CAPPlugin\b/g)].map((match) => ({ file, name: match[1] })));
}

function androidPlugins() {
  return readdirSync(androidDir)
    .filter((file) => file.endsWith(".java"))
    .flatMap((file) => {
      const source = read(path.join(androidDir, file));
      if (!source.includes("@CapacitorPlugin")) return [];
      return [...source.matchAll(/class\s+(\w+)\s+extends\s+Plugin\b/g)].map((match) => ({ file, name: match[1] }));
    });
}

describe("native plugin registration", () => {
  it("finds the app's own plugins", () => {
    expect(iosPlugins().map((plugin) => plugin.name)).toContain("ServerConfigPlugin");
    expect(androidPlugins().map((plugin) => plugin.name)).toContain("ServerConfigPlugin");
  });

  it("registers every iOS plugin in MainViewController and builds its file", () => {
    const controller = read(path.join(iosDir, "MainViewController.swift"));
    const project = read(path.join(root, "ios/App/App.xcodeproj/project.pbxproj"));
    for (const { file, name } of iosPlugins()) {
      expect(controller, `${name} is not registered`).toContain(`registerPluginInstance(${name}())`);
      expect(project, `${file} is not in the App target's sources`).toContain(`/* ${file} in Sources */,`);
    }
  });

  // #787 — Android's WebView refuses a custom scheme with a host as an allowed
  // origin, and Capacitor then leaves a server on its own port without its
  // plugin list.
  // The scheme is set twice: in the config, and again for a saved server.
  it("serves the Android app from a scheme the WebView accepts as an origin", () => {
    const activity = read(path.join(androidDir, "MainActivity.java"));
    expect(read(path.join(root, "capacitor.config.ts"))).toMatch(/androidScheme: "https"/);
    expect(activity).toContain('.setAndroidScheme("https")');
  });

  // #787 — an http server's pages are trusted through Capacitor's serverURL,
  // which would also open the app on the server and let its pages read the
  // app's files. The three lines only make sense together, and no CI job runs
  // the iOS app.
  it("undoes the side effects of trusting an http server on iOS", () => {
    const controller = read(path.join(iosDir, "MainViewController.swift"));
    expect(controller).toContain("ServerConfigPlugin.cleartextOrigin(saved)");
    expect(controller).toContain("startURL = bridge.config.localURL");
    expect(controller).toContain("webViewAssetHandler.setServerUrl(bridge.config.localURL)");
  });

  // #787 review — a page the app trusts could otherwise make its own files
  // the app's start page for good, past the bundled-page checks of #712.
  it("never starts from a page other than the one in the app", () => {
    expect(read(path.join(root, "capacitor.config.ts"))).toMatch(/cordova: \{\s+preferences: \{ DisableDeploy: "true" \}/);
    expect(read(path.join(root, "node_modules/@capacitor/ios/Capacitor/Capacitor/CAPBridgeViewController.swift"))).toContain(
      "if !isNewBinary && !descriptor.cordovaDeployDisabled {",
    );
    expect(
      read(path.join(root, "node_modules/@capacitor/android/capacitor/src/main/java/com/getcapacitor/Bridge.java")),
    ).toContain("if (!isDeployDisabled() && !isNewBinary()) {");
  });

  // #787 — the above leans on parts of Capacitor that aren't documented. If an
  // upgrade fails here, check on a device that an http server's pages can still
  // call native plugins, can't read the app's files, and that the app opens on
  // its own page, before changing this test.
  it("still finds the Capacitor internals the http server fix relies on", () => {
    const ios = path.join(root, "node_modules/@capacitor/ios/Capacitor/Capacitor");
    expect(read(path.join(ios, "WebViewDelegationHandler.swift"))).toContain(
      "let isAppOrigin = !appURLs(scheme: origin.protocol, host: origin.host, port: origin.port).isEmpty",
    );
    expect(read(path.join(ios, "WebViewAssetHandler.swift"))).toContain("open func setServerUrl(_ serverUrl: URL?)");
    expect(read(path.join(ios, "CAPBridgeViewController.swift"))).toContain("let url = bridge.config.appStartServerURL");
    const bridge = read(path.join(root, "node_modules/@capacitor/android/capacitor/src/main/java/com/getcapacitor/Bridge.java"));
    expect(bridge).toMatch(/if \(!allowNavigation\.startsWith\("http"\)\) \{\s+allowedOriginRules\.add\("https:\/\/" \+ allowNavigation\);\s+\} else \{\s+allowedOriginRules\.add\(allowNavigation\);/);
  });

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

  it("registers every Android plugin in MainActivity", () => {
    const activity = read(path.join(androidDir, "MainActivity.java"));
    for (const { name } of androidPlugins()) {
      expect(activity, `${name} is not registered`).toContain(`registerPlugin(${name}.class)`);
    }
  });
});
