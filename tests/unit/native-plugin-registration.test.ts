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

// Plugins ("Name") and methods ("Name.method") that only one platform has, and
// why. One still to be built for the other platform names its issue
// (docs/mobile/platform-parity.md).
const ONE_PLATFORM: Record<string, string> = {
  BackupExclusion: "Android turns device backups off for the whole app (#492).",
  Intents: "Siri and Shortcuts are iPhone features (#533, #542).",
};

/** An issue number, or a reason of more than one word. */
const saysWhy = (reason: string) => /#\d+|\w+\s+\w+/.test(reason);

/** Every plugin and method, under the names the pages call them by. */
function callable(sources: string[], name: RegExp, method: RegExp) {
  return sources.flatMap((commented) => {
    const source = commented.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    const names = [...source.matchAll(name)].map((match) => match[1]);
    // With two plugins in a file, one's methods would count as the other's.
    expect(names, "one plugin to a file").toHaveLength(1);
    const plugin = names[0];
    const methods = [...source.matchAll(method)].map((match) => `${plugin}.${match[1]}`);
    // A method written in a way the pattern doesn't know would go unseen.
    expect(methods, `${plugin}'s methods`).toHaveLength(source.match(/@PluginMethod\b|CAPPluginMethod\(/g)?.length ?? 0);
    return [plugin, ...methods];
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
    expect(controller).toContain("ServerUrlRules.cleartextOrigin(saved)");
    expect(controller).toContain("startURL = bridge.config.localURL");
    expect(controller).toContain("webViewAssetHandler.setServerUrl(bridge.config.localURL)");
  });

  // #787 review — a page the app trusts could otherwise make its own files
  // the app's start page for good, past the bundled-page checks of #712.
  // Capacitor 9 reads its own DisableDeploy switch only when a Cordova plugin
  // is installed, so the app does it: iOS skips the step that reads the saved
  // path, and Android forgets the path before the bridge is made.
  it("never starts from a page other than the one in the app", () => {
    const withoutComments = (source: string) => source.replace(/\/\/.*$/gm, "");
    expect(withoutComments(read(path.join(iosDir, "MainViewController.swift")))).toContain("override func updateAppLocationIfNeeded() {}");
    const iosController = read(path.join(root, "node_modules/@capacitor/ios/Sources/Capacitor/CAPBridgeViewController.swift"));
    expect(iosController).toContain("open func updateAppLocationIfNeeded() {");
    // The only reader of the saved path, and the only call to it.
    expect(iosController.match(/KeyValueStore\.standard\["serverBasePath"/g)).toHaveLength(1);
    expect(iosController.match(/updateAppLocationIfNeeded\(\)/g)).toHaveLength(2);

    expect(withoutComments(read(path.join(androidDir, "MainActivity.java")))).toMatch(
      /getSharedPreferences\(WebView\.WEBVIEW_PREFS_NAME, MODE_PRIVATE\)\.edit\(\)\.remove\(WebView\.CAP_SERVER_PATH\)\.apply\(\);\s+super\.onCreate\(savedInstanceState\);/,
    );
    const androidBridge = read(path.join(root, "node_modules/@capacitor/android/capacitor/src/main/java/com/getcapacitor/Bridge.java"));
    expect(androidBridge).toMatch(
      /com\.getcapacitor\.plugin\.WebView\.WEBVIEW_PREFS_NAME,\s+Activity\.MODE_PRIVATE\s+\);\s+String path = prefs\.getString\(com\.getcapacitor\.plugin\.WebView\.CAP_SERVER_PATH, null\);/,
    );
    expect(androidBridge.match(/getString\(com\.getcapacitor\.plugin\.WebView\.CAP_SERVER_PATH/g)).toHaveLength(1);
  });

  // #787 — the above leans on parts of Capacitor that aren't documented. If an
  // upgrade fails here, check on a device that an http server's pages can still
  // call native plugins, can't read the app's files, and that the app opens on
  // its own page, before changing this test.
  it("still finds the Capacitor internals the http server fix relies on", () => {
    const ios = path.join(root, "node_modules/@capacitor/ios/Sources/Capacitor");
    expect(read(path.join(ios, "WebViewDelegationHandler.swift"))).toContain(
      "let isAppOrigin = !appURLs(scheme: origin.protocol, host: origin.host, port: origin.port).isEmpty",
    );
    expect(read(path.join(ios, "WebViewAssetHandler.swift"))).toContain("open func setServerUrl(_ serverUrl: URL?)");
    expect(read(path.join(ios, "CAPBridgeViewController.swift"))).toContain("let url = bridge.config.appStartServerURL");
    const bridge = read(path.join(root, "node_modules/@capacitor/android/capacitor/src/main/java/com/getcapacitor/Bridge.java"));
    expect(bridge).toMatch(/if \(!allowNavigation\.startsWith\("http"\)\) \{\s+allowedOriginRules\.add\("https:\/\/" \+ allowNavigation\);\s+\} else \{\s+allowedOriginRules\.add\(allowNavigation\);/);
  });

  // A server's pages may call only the plugins the web app uses. The native
  // lists are written by hand, so check them against the web app and each other.
  it("lets a server's pages call only the plugins the web app uses", () => {
    const swift = read(path.join(iosDir, "MainViewController.swift"));
    const java = read(path.join(androidDir, "ServerUrlRules.java"));
    const names = (source: string, start: RegExp) => [...(start.exec(source)?.[1] ?? "").matchAll(/"(\w+)"/g)].map((m) => m[1]).sort();
    const ios = names(swift, /serverPagePlugins: Set<String> = \[([^\]]*)\]/);
    expect(ios).toEqual(["Console", "HearthShare", "LocalNotifications", "Network"]);
    expect(names(java, /SERVER_PAGE_PLUGINS = Arrays\.asList\(([^)]*)\)/)).toEqual(ios);

    const packages = new Set<string>();
    const registered = new Set<string>();
    for (const file of readdirSync(path.join(root, "src"), { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file)) continue;
      const source = read(path.join(root, "src", file));
      for (const m of source.matchAll(/from "(@capacitor\/[\w-]+|@capacitor-community\/[\w-]+|@revenuecat\/[\w-]+)"/g)) packages.add(m[1]);
      for (const m of source.matchAll(/registerPlugin(?:<[^(]*>)?\("(\w+)"/g)) registered.add(m[1]);
    }
    expect([...packages].sort()).toEqual(["@capacitor/core", "@capacitor/local-notifications", "@capacitor/network"]);
    expect([...registered].sort()).toEqual(["HearthShare", "LocalNotifications"]);
  });

  // The guard replaces Capacitor's own handler, so it has to be installed, and
  // before the first page loads. If an upgrade fails here, check on a device
  // that a server's page is still refused the other plugins.
  it("puts the page check in front of Capacitor's message handler", () => {
    expect(read(path.join(iosDir, "MainViewController.swift"))).toContain("PageMessageHandler.install(on: bridge)");
    expect(read(path.join(androidDir, "ServerConfigPlugin.java"))).toMatch(/void load\(\) \{\s+PageMessageHandler\.install\(getBridge\(\)\);/);
    const ios = path.join(root, "node_modules/@capacitor/ios/Sources/Capacitor");
    expect(read(path.join(ios, "WebViewDelegationHandler.swift"))).toContain('private let handlerName = "bridge"');
    const android = path.join(root, "node_modules/@capacitor/android/capacitor/src/main/java/com/getcapacitor");
    expect(read(path.join(android, "MessageHandler.java"))).toContain('addWebMessageListener(webView, "androidBridge"');
    expect(read(path.join(android, "Bridge.java"))).toMatch(
      /this\.msgHandler = new MessageHandler\(this, webView\);[\s\S]*this\.registerAllPlugins\(\);\s+this\.loadWebView\(\);/,
    );
  });

  // The SQLite plugin excluded its folder from backups by itself up to 8.x.
  // From 9.0.0 it sets the flag from this setting on every start, default off.
  it("keeps the iPhone's database out of iCloud and computer backups", () => {
    expect(read(path.join(root, "capacitor.config.ts"))).toMatch(/^\s+iosExcludeFromBackup: true,$/m);
    expect(
      read(path.join(root, "node_modules/@capacitor-community/sqlite/ios/Sources/CapacitorSQLitePlugin/CapacitorSQLitePlugin.swift")),
    ).toContain('config.iosExcludeFromBackup = configPlugin.getBoolean("iosExcludeFromBackup", false)');
  });

  it("registers every Android plugin in MainActivity", () => {
    const activity = read(path.join(androidDir, "MainActivity.java"));
    for (const { name } of androidPlugins()) {
      expect(activity, `${name} is not registered`).toContain(`registerPlugin(${name}.class)`);
    }
  });

  // The pages treat a missing plugin as "not available", so a feature built
  // for one phone only would just not appear on the other.
  it("has the same plugins and methods on iPhone and Android", () => {
    const ios = callable(
      iosPlugins().map(({ file }) => read(path.join(iosDir, file))),
      /let jsName = "(\w+)"/g,
      /CAPPluginMethod\(\s*name: "(\w+)"/g,
    );
    const android = callable(
      androidPlugins().map(({ file }) => read(path.join(androidDir, file))),
      /@CapacitorPlugin\(\s*name = "(\w+)"/g,
      /@PluginMethod(?:\([^)]*\))?\s+public void (\w+)\(/g,
    );
    expect(ios).toContain("ServerConfig.setServerUrl");
    expect(android).toContain("ServerConfig.setServerUrl");
    const onOne = [...ios.filter((name) => !android.includes(name)), ...android.filter((name) => !ios.includes(name))]
      // A plugin that is listed covers its methods.
      .filter((name) => !name.includes(".") || !(name.split(".")[0] in ONE_PLATFORM));
    expect(onOne.sort()).toEqual(Object.keys(ONE_PLATFORM).sort());
  });

  it("says why a plugin or method is on one platform only", () => {
    for (const empty of ["", "  ", "TODO"]) expect(saysWhy(empty)).toBe(false);
    expect(saysWhy("#492")).toBe(true);
    expect(Object.keys(ONE_PLATFORM).filter((name) => !saysWhy(ONE_PLATFORM[name]))).toEqual([]);
  });
});
