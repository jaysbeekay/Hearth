#!/usr/bin/env node
// Bundles the rules listed in ios-shell/rules.ts into ios-shell/www/rules.js,
// the plain script the phone app loads before app.js (ADR 0010).
//
//   npm run build:shell-rules   write the script
//   npm run check:shell-rules   fail if the committed script is out of date

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Linter } from "eslint";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENTRY = path.join(ROOT, "ios-shell", "rules.ts");
const OUTPUT = path.join(ROOT, "ios-shell", "www", "rules.js");
const RULES_DIR = path.join(ROOT, "src", "lib") + path.sep;

// The oldest Android WebView (#1199) and iOS the phone app runs on.
// This covers syntax only: a built-in method newer than these isn't converted.
const TARGET = ["chrome93", "ios16"];

const BANNER = `// Generated from src/lib by \`npm run build:shell-rules\`. Do not edit.
// The rules it holds are listed in ios-shell/rules.ts (ADR 0010).`;

// Every import must lead to a file in src/lib. That leaves out npm packages,
// Node built-ins and the database client, however deep the import is.
const onlyRuleModules = {
  name: "only-rule-modules",
  setup(bundler) {
    bundler.onResolve({ filter: /.*/ }, async (args) => {
      if (args.pluginData === "resolving" || args.kind === "entry-point") return undefined;
      const { importer, resolveDir, kind } = args;
      const found = await bundler.resolve(args.path, { importer, resolveDir, kind, pluginData: "resolving" });
      if (found.errors.length === 0 && !found.external && found.path.startsWith(RULES_DIR)) return found;
      const from = path.relative(ROOT, importer);
      return { errors: [{ text: `The phone app's rules can't use "${args.path}", imported by ${from}: it isn't a rule module in src/lib.` }] };
    });
  },
};

// Server-only code that needs no import (process, fetch, Buffer) shows up as a
// global that isn't part of JavaScript, or through globalThis. The app's page
// also forbids eval (#1201).
function assertPure(code) {
  const problems = new Linter().verify(code, {
    languageOptions: { ecmaVersion: 2022, sourceType: "script", globals: { Intl: "readonly", globalThis: "off" } },
    linterOptions: { noInlineConfig: true },
    rules: { "no-undef": ["error", { typeof: true }], "no-eval": "error", "no-implied-eval": "error", "no-new-func": "error" },
  });
  if (problems.length === 0) return;
  const lines = problems.map(({ line, message }) => `  line ${line}: ${message}`);
  throw new Error(`The phone app's rules must be plain JavaScript, with no environment, network or page access:\n${lines.join("\n")}`);
}

// Turns the bundle's closing `export { a, b as c };` into an object.
// esbuild can expose a global itself, but adds helper functions for it.
function asObject(bundle) {
  const [body, names, ...rest] = bundle.split("\nexport {");
  if (names === undefined || rest.length > 0) throw new Error("Expected the phone app's rules to end with one list of exports.");
  const properties = names.replace(/(\w+) as (\w+)/g, "$2: $1").trimEnd();
  return `(() => {\n${body}\nreturn {${properties}\n})();\n`;
}

/** The generated script, for the exports in `entry` (ios-shell/rules.ts). */
export async function buildShellRules(entry = readFileSync(ENTRY, "utf8")) {
  const { outputFiles } = await build({
    stdin: { contents: entry, loader: "ts", resolveDir: path.dirname(ENTRY), sourcefile: "rules.ts" },
    absWorkingDir: ROOT,
    bundle: true,
    write: false,
    format: "esm",
    target: TARGET,
    charset: "utf8",
    plugins: [onlyRuleModules],
    logLevel: "silent",
  });
  const rules = asObject(outputFiles[0].text);
  assertPure(rules);
  return `${BANNER}\nglobalThis.HearthRules = ${rules}`;
}

/** Throws unless `committed` is what the rules in src/lib generate now. */
export async function checkShellRules(committed = readFileSync(OUTPUT, "utf8")) {
  const current = await buildShellRules();
  if (committed === current) return;
  throw new Error("ios-shell/www/rules.js is out of date. Run `npm run build:shell-rules` and commit the result.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.includes("--check")) await checkShellRules();
    else writeFileSync(OUTPUT, await buildShellRules());
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
