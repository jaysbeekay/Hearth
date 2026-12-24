import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #834: both app stores want the policy linked inside the app.
const URL = "https://github.com/jaysbeekay/Hearth/blob/main/PRIVACY.md";
const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

describe("privacy policy (#834)", () => {
  it.each([
    ["ios-shell/www/index.html", 2],
    ["ios-shell/www/app.js", 1],
    ["src/app/(app)/help/page.tsx", 1],
  ])("%s links to the public copy", (file, count) => {
    const links = read(file).match(/https:\/\/[^"\s]*PRIVACY\.md/g) ?? [];
    expect(links).toEqual(Array(count).fill(URL));
  });

  // Installed apps keep this address, so moving the file would break their links.
  it("is still at the address the apps open", () => {
    expect(read(URL.split("/blob/main/")[1])).toMatch(/^# /);
  });

  it("names the developer as the store listings do", () => {
    expect(read("PRIVACY.md")).toContain("developed by CJAK Consulting");
  });

  it("gives the contact address in words, out of reach of address scrapers", () => {
    const policy = read("PRIVACY.md");
    expect(policy).toMatch(/privacy \[at\] \S+/);
    expect(policy).not.toMatch(/@|mailto:|&#/);
  });
});
