import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #621: the phone shell's text follows the phone's text-size setting, so no
// font size in its files is a fixed number of px.

const shellDir = path.join(__dirname, "..", "..", "ios-shell", "www");
const read = (file: string) => readFileSync(path.join(shellDir, file), "utf8");

describe("phone shell text size (#621)", () => {
  const css = read("style.css");

  it("sizes every piece of text in --text-unit", () => {
    const sizes = [...css.matchAll(/font-size:\s*([^;]+);/g)].map((match) => match[1]);
    expect(sizes.length).toBeGreaterThan(20);
    expect(sizes.filter((size) => size !== "inherit" && !size.includes("var(--text-unit)"))).toEqual([]);
  });

  it("ties --text-unit to the root's size, a 17th of it where iOS gives the root its body size", () => {
    expect(css).toMatch(/html \{\s*--text-unit: min\(calc\(1rem \/ 16\), 2px\);\s*\}/);
    expect(css).toMatch(/@supports \(font: -apple-system-body\) \{\s*html \{\s*font: -apple-system-body;\s*--text-unit: min\(calc\(1rem \/ 17\), 2px\);\s*\}\s*\}/);
  });

  it("gives body its own size, so nothing inherits the root's 17px on iOS", () => {
    expect(css).toMatch(/\nbody \{[^}]*font-size: calc\(16 \* var\(--text-unit\)\);/);
  });

  it("sets no font size outside the stylesheet", () => {
    for (const file of ["app.js", "index.html"]) {
      expect(read(file), file).not.toMatch(/font-size|fontSize|font:\s/);
    }
  });
});
