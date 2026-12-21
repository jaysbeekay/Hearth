import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #733: the mobile shell (ios-shell/www/app.js, no build step) used to treat
// any ServerConfig error containing "cancel" as the person cancelling, which
// hid real errors such as one echoing http://cancel.example.com.
const source = readFileSync(path.join(__dirname, "../../ios-shell/www/app.js"), "utf8");

function block(pattern: RegExp, name: string): string {
  const match = source.match(pattern);
  if (!match) throw new Error(`${name} not found in ios-shell/www/app.js`);
  return match[0];
}

const isNativeCancel = new Function(
  `${block(/^function isNativeCancel\(error\) \{[\s\S]*?^\}$/m, "isNativeCancel")}\nreturn isNativeCancel;`,
)() as (error: unknown) => boolean;

describe("isNativeCancel", () => {
  it("is true only for the plugin's exact Cancelled rejection", () => {
    expect(isNativeCancel(new Error("Cancelled"))).toBe(true);
    expect(isNativeCancel(new Error("Address must be https://, or http:// to a local hostname (http://cancel.example.com)"))).toBe(false);
    expect(isNativeCancel(new Error("Request cancelled by the server"))).toBe(false);
    expect(isNativeCancel(new Error("Wrong password or invalid certificate file"))).toBe(false);
    expect(isNativeCancel(undefined)).toBe(false);
    expect(isNativeCancel({})).toBe(false);
  });

  it("is what the server and certificate handlers use", () => {
    const connect = block(/\$\("connect-form"\)\.addEventListener[\s\S]*?^\s*\}\);$/m, "connect-form handler");
    const importCert = block(/\$\("import-cert-btn"\)\.addEventListener[\s\S]*?^\}\);$/m, "import-cert-btn handler");
    for (const handler of [connect, importCert]) {
      expect(handler).toContain("isNativeCancel(error)");
      expect(handler).not.toMatch(/\/cancel\/i/);
    }
  });
});
