import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// pdf.js loads its scan decoders by fixed name from /pdfjs/ (#942). They are
// copied from the installed package, so they can't drift from package-lock.
describe("scripts/copy-pdfjs-assets.mjs", () => {
  it("puts the installed pdf.js scan decoders and their licences in public/pdfjs", () => {
    execFileSync(process.execPath, ["scripts/copy-pdfjs-assets.mjs"]);
    for (const name of ["jbig2_nowasm_fallback.js", "openjpeg_nowasm_fallback.js", "LICENSE_JBIG2", "LICENSE_OPENJPEG"]) {
      const served = readFileSync(`public/pdfjs/${name}`);
      expect(served.equals(readFileSync(`node_modules/pdfjs-dist/wasm/${name}`))).toBe(true);
    }
    expect(readFileSync("public/pdfjs/LICENSE_PDFJS").length).toBeGreaterThan(0);
  });
});
