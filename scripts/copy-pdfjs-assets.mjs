// Copies pdf.js's plain-JS scan decoders into public/pdfjs (#942).
//
// The Upload PDF preview runs pdf.js with wasm off (the CSP has no
// 'wasm-unsafe-eval'), and pdf.js then loads these by fixed file name from
// its wasmUrl, so they can't go through the bundler, which renames files.
// They are copied from the installed package before `dev`, `build` and the
// e2e run rather than committed, so they always match package-lock.json.
import { copyFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const from = path.join(root, "node_modules", "pdfjs-dist", "wasm");
const to = path.join(root, "public", "pdfjs");

const FILES = [
  "jbig2_nowasm_fallback.js",
  "openjpeg_nowasm_fallback.js",
  "LICENSE_JBIG2",
  "LICENSE_OPENJPEG",
  "LICENSE_PDFJS_JBIG2",
  "LICENSE_PDFJS_OPENJPEG",
];

mkdirSync(to, { recursive: true });
for (const name of FILES) copyFileSync(path.join(from, name), path.join(to, name));
copyFileSync(path.join(root, "node_modules", "pdfjs-dist", "LICENSE"), path.join(to, "LICENSE_PDFJS"));
