import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #1112 — Hearth is offered when another app shares or opens a file. None of
// this fails a build when it goes missing or drifts: the phone just stops
// offering Hearth, or offers it for a file the app then refuses.

const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

const shell = read("ios-shell/www/app.js");
const manifest = read("android/app/src/main/AndroidManifest.xml");
const plist = read("ios/App/App/Info.plist");

/** The types the app's own file picker takes. */
const accepted = [...(/const ALLOWED_MIME_TYPES = new Set\(\[([^\]]*)\]/.exec(shell)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();

function activity(name: string) {
  return new RegExp(`<activity(?=[^>]*android:name="\\.${name}")[\\s\\S]*?</activity>`).exec(manifest)?.[0] ?? "";
}

function filterTypes(source: string, action: string) {
  const filter = [...source.matchAll(/<intent-filter[\s\S]*?<\/intent-filter>/g)].map((m) => m[0]).find((f) => f.includes(`android.intent.action.${action}"`)) ?? "";
  return [...filter.matchAll(/android:mimeType="([^"]+)"/g)].map((m) => m[1]).sort();
}

describe("a file sent to Hearth from another app (#1112)", () => {
  it("reads the app's accepted types", () => {
    expect(accepted).toContain("application/pdf");
    expect(accepted.length).toBeGreaterThan(3);
  });

  it("offers Hearth on Android for sharing exactly the types the app accepts", () => {
    expect(filterTypes(activity("ShareReceiverActivity"), "SEND")).toEqual(accepted);
  });

  it("offers Hearth on Android for opening documents, not photos, and only from a content address", () => {
    const receiver = activity("ShareReceiverActivity");
    expect(filterTypes(receiver, "VIEW")).toEqual(accepted.filter((type) => !type.startsWith("image/")));
    const view = [...receiver.matchAll(/<intent-filter[\s\S]*?<\/intent-filter>/g)].map((m) => m[0]).find((f) => f.includes('action.VIEW"')) ?? "";
    expect([...view.matchAll(/android:scheme="([^"]+)"/g)].map((m) => m[1])).toEqual(["content"]);
    expect(manifest).not.toContain("SEND_MULTIPLE");
  });

  // singleTop MainActivity would start a second copy of itself, on the same
  // database, inside the sending app's task.
  it("keeps shares away from MainActivity and the receiver out of Recents", () => {
    const main = activity("MainActivity");
    expect(main).toContain('android:launchMode="singleTop"');
    expect(main).not.toMatch(/action\.(SEND|VIEW)"/);
    const receiver = activity("ShareReceiverActivity");
    expect(receiver).toContain('android:excludeFromRecents="true"');
    expect(receiver).toContain('android:noHistory="true"');
    expect(receiver).toContain('android:taskAffinity=""');
  });

  it("checks the address and the size before Android keeps a file", () => {
    const receiver = read("android/app/src/main/java/com/hearthapp/app/ShareReceiverActivity.java");
    expect(receiver).toMatch(/SharedFileRules\.mayRead\(uri\.getScheme\(\), uri\.getAuthority\(\), getPackageName\(\)\)\) \{\s+SharedInbox\.save\(/);
    expect(read("android/app/src/main/java/com/hearthapp/app/SharedFileRules.java")).toContain("MAX_BYTES = 15L * 1024 * 1024");
    expect(read("ios/App/App/HearthSharePlugin.swift")).toContain("maxBytes = 15 * 1024 * 1024");
    expect(shell).toContain("const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;");
  });

  it("offers Hearth on iPhone for the types the app accepts, as a copy", () => {
    const types = /<key>CFBundleDocumentTypes<\/key>[\s\S]*?<key>LSItemContentTypes<\/key>\s*<array>([\s\S]*?)<\/array>/.exec(plist)?.[1] ?? "";
    expect([...types.matchAll(/<string>([^<]+)<\/string>/g)].map((m) => m[1]).sort()).toEqual([
      "com.adobe.pdf",
      "com.microsoft.word.doc",
      "org.openxmlformats.wordprocessingml.document",
      "org.webmproject.webp",
      "public.heic",
      "public.jpeg",
      "public.png",
    ]);
    // One per accepted type; a new type needs its identifier added here too.
    expect(accepted).toHaveLength(7);
    // App Store Connect asks for an answer either way (ITMS-90737). A copy,
    // so Hearth never holds on to the sender's original.
    expect(plist).toMatch(/<key>LSSupportsOpeningDocumentsInPlace<\/key>\s*<false\/>/);
    expect(plist).not.toContain("UISupportsDocumentBrowser");
  });

  it("hands an opened file to the shared inbox on iPhone, and other addresses to Capacitor", () => {
    expect(read("ios/App/App/App.swift")).toMatch(
      /if url\.isFileURL \{\s+SharedInbox\.receive\(url\)\s+\} else \{\s+SceneDelegateProxy\.shared\.handle\(openURL: url\)/,
    );
  });
});
