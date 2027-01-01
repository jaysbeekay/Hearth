import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import cases from "../fixtures/server-address-cases.json";

// #799: the phone app's own copy of the rule for http:// addresses. The Swift
// and Java copies run the same cases in tests/ios/ServerUrlRulesChecks.swift
// and ServerUrlRulesTest.java. The shell has no build step, so its functions
// are lifted out of the source and run here.
const root = path.join(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

function loadShellRules() {
  const source = read("ios-shell/www/app.js");
  const block = (start: string, end: string) => {
    const from = source.indexOf(start);
    const to = source.indexOf(end, from);
    if (from < 0 || to < 0) throw new Error(`${start} not found in ios-shell/www/app.js`);
    return source.slice(from, to);
  };
  return new Function(
    `${block("const CLEARTEXT_HOSTS", "const MAX_UPLOAD_BYTES")}
     ${block("function allowsCleartext(", "function recordAttempt(")}
     return { normalizeUrl, httpAlternative, needsHttpWarning };`,
  )() as {
    normalizeUrl: (raw: string) => string;
    httpAlternative: (url: string) => string | null;
    needsHttpWarning: (url: string) => boolean;
  };
}

const shell = loadShellRules();

describe("http:// server addresses in the phone app's shell (#799)", () => {
  it.each(cases.allowed)("accepts %s", (url) => {
    expect(shell.normalizeUrl(url).toLowerCase()).toBe(url.toLowerCase());
  });

  it.each(cases.refused)("refuses %s", (url) => {
    expect(() => shell.normalizeUrl(url)).toThrow();
  });

  it("refuses a host that only looks local before a backslash", () => {
    expect(() => shell.normalizeUrl("http://example.com\\.local")).toThrow();
    expect(() => shell.normalizeUrl("http://192.168.1.20\\@example.com")).toThrow();
  });

  it("writes an IPv6 address the way pages report it", () => {
    expect(shell.normalizeUrl("http://[FD00:0:0::1]:3000/hearth")).toBe("http://[fd00::1]:3000/hearth");
  });

  it("warns for home network IP addresses over http only", () => {
    for (const url of ["http://10.0.0.5", "http://172.16.0.5:3000", "http://192.168.1.20:3000", "http://[fd00::1]:3000"]) {
      expect(shell.needsHttpWarning(url), url).toBe(true);
    }
    for (const url of ["https://192.168.1.20:3000", "http://localhost:3000", "http://127.0.0.1", "http://[::1]", "http://hearth.local"]) {
      expect(shell.needsHttpWarning(url), url).toBe(false);
    }
  });

  it("offers http only for an address it would accept", () => {
    expect(shell.httpAlternative("https://192.168.1.20:3000")).toBe("http://192.168.1.20:3000");
    expect(shell.httpAlternative("https://192.169.1.20:3000")).toBeNull();
    expect(shell.httpAlternative("https://hearth.example.com")).toBeNull();
  });
});

// Checked as text, because no CI job opens an http page on a phone.
describe("the phones' own settings for http (#799)", () => {
  it("names only the home network ranges and home.arpa in iOS App Transport Security", () => {
    const plist = read("ios/App/App/Info.plist");
    const ats = /<key>NSAppTransportSecurity<\/key>([\s\S]*?)<key>NSCameraUsageDescription/.exec(plist)?.[1] ?? "";
    const keys = [...ats.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1]);
    expect(keys.filter((key) => !key.startsWith("NS"))).toEqual(["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "fc00::/7", "home.arpa"]);
    // Each of the five is switched on.
    expect(ats.match(/<key>NSExceptionAllowsInsecureHTTPLoads<\/key>\s*<true\/>/g)).toHaveLength(5);
    expect(ats).not.toContain("<false/>");
    expect(plist).not.toContain("NSAllowsArbitraryLoads");
  });

  it("has Android's own code refuse what its settings can't", () => {
    const client = read("android/app/src/main/java/com/hearthapp/app/MtlsWebViewClient.java");
    // A refused resource gets an empty 403, and a refused page isn't loaded.
    expect(client).toMatch(/shouldInterceptRequest\([^)]*\) \{\s+if \(ServerUrlRules\.refusesLoad\([^{]*\) \{\s+return new WebResourceResponse\("text\/plain", "utf-8", 403,/);
    expect(client).toMatch(/if \(!ServerUrlRules\.refusesLoad\([^;]*\) return false;\s+if \(request\.isForMainFrame\(\)\) view\.loadUrl\(bridge\.getErrorUrl\(\)\);\s+return true;/);
  });
});
