import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #1082 — the Android side of true push. The Java is compiled and
// PushCryptoTest run by the Android check workflow; this holds the wiring a
// build can't catch: the names the server's pages call, and that a build with
// no relay or no Firebase project offers no push at all.

const root = process.cwd();
const java = (file: string) => readFileSync(path.join(root, "android/app/src/main/java/com/hearthapp/app", file), "utf8");
const manifest = readFileSync(path.join(root, "android/app/src/main/AndroidManifest.xml"), "utf8");

describe("Android push plugin", () => {
  const plugin = java("HearthPushPlugin.java");
  const service = java("HearthPushService.java");

  it("answers to the name and methods src/lib/nativePush.ts calls", () => {
    expect(plugin).toContain('@CapacitorPlugin(name = "HearthPush"');
    for (const method of ["register", "current", "unregister"]) {
      expect(plugin).toMatch(new RegExp(`@PluginMethod\\s+public void ${method}\\(PluginCall call\\)`));
    }
    expect(plugin).toContain('notifyListeners("reminderTapped", tap, true)');
  });

  it("is offered only by a build with an https relay and a Firebase project", () => {
    const activity = java("MainActivity.java");
    expect(activity).toMatch(/if \(HearthPushPlugin\.configured\(this\)\) \{\s*registerPlugin\(HearthPushPlugin\.class\);/);
    expect(activity.match(/HearthPushPlugin\.class/g)).toHaveLength(1);
    expect(plugin).toContain("return relay(context) != null && !FirebaseApp.getApps(context).isEmpty();");
    expect(manifest).toMatch(/android:name="com\.cjak\.hearth\.PUSH_RELAY_URL"\s+android:value="\$\{hearthPushRelayUrl\}"/);
    const gradle = readFileSync(path.join(root, "android/app/build.gradle"), "utf8");
    expect(gradle).toContain('manifestPlaceholders = [hearthPushRelayUrl: System.getenv("HEARTH_PUSH_RELAY_URL") ?: ""]');
  });

  it("makes no push token until a member turns push on, and keeps its service private", () => {
    expect(manifest).toMatch(/android:name="firebase_messaging_auto_init_enabled"\s+android:value="false"/);
    const declared = manifest.match(/<service\s[^>]*HearthPushService"[\s\S]*?<\/service>/)?.[0] ?? "";
    expect(declared).toContain('android:exported="false"');
    expect(declared).toContain("com.google.firebase.MESSAGING_EVENT");
  });

  it("shows a Reminder's text only to the member push was turned on for, and nothing when push is off", () => {
    expect(service).toContain("if (registration == null) return;");
    expect(service).toContain('registration.userId.equals(reminder.optString("userId"))');
    expect(service).toContain("VISIBILITY_PRIVATE");
    expect(service + plugin + java("PushStore.java")).not.toMatch(/Log\.|printStackTrace|System\.out/);
  });

  it("opens a tapped Reminder by a one-time ticket, never by a path in the intent", () => {
    expect(service).toContain("store.keepTap(url)");
    expect(service).not.toMatch(/putExtra\([^)]*url\)/);
    expect(plugin).toContain("store.takeTap(ticket)");
  });

  it("returns the public key and never the private one", () => {
    const state = plugin.slice(plugin.indexOf("private static JSObject state("), plugin.indexOf("@PluginMethod\n    public void current"));
    expect(state).toContain('keys.put("p256dh", PushCrypto.base64url(point));');
    expect(plugin).not.toMatch(/put\([^)]*[pP]rivate/);
  });
});
