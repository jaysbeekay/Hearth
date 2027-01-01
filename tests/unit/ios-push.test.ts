import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #1082 — the iPhone side of true push. Swift isn't compiled here (the iOS
// check workflow builds it and runs tests/ios/PushCryptoChecks.swift), so this
// holds the wiring that a build can't catch: the names the server's pages
// call, and that a build with no relay offers no push at all.

const app = path.join(process.cwd(), "ios/App/App");
const read = (file: string) => readFileSync(path.join(app, file), "utf8");

describe("iPhone push plugin", () => {
  const plugin = read("HearthPushPlugin.swift");

  it("answers to the name and methods src/lib/nativePush.ts calls", () => {
    expect(plugin).toContain('public let jsName = "HearthPush"');
    for (const method of ["register", "current", "unregister"]) {
      expect(plugin).toContain(`CAPPluginMethod(name: "${method}", returnType: CAPPluginReturnPromise)`);
      expect(plugin).toContain(`@objc func ${method}(_ call: CAPPluginCall)`);
    }
    expect(plugin).toContain('notifyListeners("reminderTapped", data: ["url": url], retainUntilConsumed: true)');
    const client = readFileSync(path.join(process.cwd(), "src/lib/nativePush.ts"), "utf8");
    expect(client).toContain('registerPlugin<HearthPushPlugin>("HearthPush")');
    expect(client).toContain('addListener("reminderTapped"');
  });

  it("is offered only by a build that names an https relay", () => {
    const controller = read("MainViewController.swift");
    expect(controller).toMatch(/if HearthPushPlugin\.relayURL != nil \{\s*bridge\?\.registerPluginInstance\(HearthPushPlugin\(\)\)/);
    expect(controller.match(/HearthPushPlugin\(\)/g)).toHaveLength(1);
    expect(plugin).toContain('value.hasPrefix("https://")');
    expect(read("Info.plist")).toContain("<key>HearthPushRelayURL</key>\n\t<string>$(HEARTH_PUSH_RELAY_URL)</string>");
    // Off unless a build sets it: both configurations of the app target.
    const project = readFileSync(path.join(process.cwd(), "ios/App/App.xcodeproj/project.pbxproj"), "utf8");
    expect(project.match(/HEARTH_PUSH_RELAY_URL = "";/g)).toHaveLength(2);
  });

  it("keeps its keys on this phone only, and makes new ones each time it is turned on", () => {
    expect(plugin).toContain("kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly");
    expect(plugin).toContain("let key = P256.KeyAgreement.PrivateKey()");
    // The private key is stored, never returned to the page.
    expect(plugin).not.toMatch(/base64url\([^)]*(privateKey|rawRepresentation)/);
    expect(plugin.match(/PushCrypto\.base64url\(key\.publicKey\.x963Representation\)/g)).toHaveLength(2);
    expect(plugin).not.toMatch(/print\(|NSLog|CAPLog/);
  });

  it("is compiled into the app, with its decryption", () => {
    const project = readFileSync(path.join(process.cwd(), "ios/App/App.xcodeproj/project.pbxproj"), "utf8");
    for (const file of ["HearthPushPlugin.swift", "PushCrypto.swift"]) {
      expect(project).toContain(`/* ${file} in Sources */,`);
      expect(project).toContain(`path = ${file};`);
    }
    const workflow = readFileSync(path.join(process.cwd(), ".github/workflows/ios-check.yml"), "utf8");
    expect(workflow).toContain("ios/App/App/PushCrypto.swift tests/ios/PushCryptoChecks.swift");
  });

  it("passes Apple's answer about the push token on to the plugin", () => {
    const delegate = read("AppDelegate.swift");
    expect(delegate).toContain("didRegisterForRemoteNotificationsWithDeviceToken");
    expect(delegate).toContain("post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)");
    expect(delegate).toContain("post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)");
  });
});
