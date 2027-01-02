#!/usr/bin/env node
// Bundles code from src/lib into the plain scripts the phone app loads before
// app.js (ADR 0010): the rules listed in ios-shell/rules.ts, and the reminder
// scheduler listed in ios-shell/reminders.ts.
//
//   npm run build:shell-rules   write the scripts
//   npm run check:shell-rules   fail if a committed script is out of date

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { Linter } from "eslint";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const SHELL = path.join(ROOT, "ios-shell");
const RULES = path.join(path.dirname(fileURLToPath(import.meta.url)), "../ios-shell/www/rules.js");
const REMINDERS = path.join(path.dirname(fileURLToPath(import.meta.url)), "../ios-shell/www/reminders.js");
/** Each script, where it is kept, and the globals it may use besides JavaScript's own. */
export const SCRIPTS = {
  rules: { entry: "rules.ts", output: "rules.js", read: () => readFileSync(RULES, "utf8"), write: (code) => writeFileSync(RULES, code), globalName: "HearthRules", holds: "The rules it holds are", globals: {} },
  // Kept apart from the rules, which stay pure: this one waits for the phone.
  reminders: { entry: "reminders.ts", output: "reminders.js", read: () => readFileSync(REMINDERS, "utf8"), write: (code) => writeFileSync(REMINDERS, code), globalName: "HearthReminders", holds: "The scheduler it holds is", globals: { setTimeout: "readonly", clearTimeout: "readonly" } },
};
const RULES_DIR = path.join(ROOT, "src", "lib") + path.sep;

// The oldest Android WebView (#1199) and iOS (#1195) the phone app runs on.
// This covers syntax only: a built-in method newer than these isn't converted.
const TARGET = ["chrome93", "ios17"];

const banner = ({ entry, holds }) => `// Generated from src/lib by \`npm run build:shell-rules\`. Do not edit.
// ${holds} listed in ios-shell/${entry} (ADR 0010).`;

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
// global that isn't part of JavaScript. The app's page also forbids eval (#1201).
function assertPure(code, globals) {
  const problems = new Linter().verify(code, {
    languageOptions: { ecmaVersion: 2022, sourceType: "script", globals: { Intl: "readonly", ...globals } },
    linterOptions: { noInlineConfig: true },
    rules: { "no-undef": ["error", { typeof: true }], "no-eval": "error", "no-implied-eval": "error", "no-new-func": "error" },
  });
  if (problems.length === 0) return;
  const lines = problems.map(({ line, message }) => `  line ${line}: ${message}`);
  throw new Error(`The phone app's rules must be plain JavaScript, with no environment, network or page access:\n${lines.join("\n")}`);
}

// Turns the bundle's closing `export { a, b as c };` into the script's
// global object. esbuild can expose a global itself, but adds helper functions for it.
function asGlobal(bundle, script) {
  const [body, names, ...rest] = bundle.split("\nexport {");
  if (names === undefined || rest.length > 0) throw new Error("Expected the phone app's script to end with one list of exports.");
  const properties = names.replace(/(\w+) as (\w+)/g, "$2: $1").trimEnd();
  return `${banner(script)}\nglobalThis.${script.globalName} = (() => {\n${body}\nreturn {${properties}\n})();\n`;
}

/** The generated script, for the script's entry file or the exports in `source`. */
export async function buildShellRules(source, script = SCRIPTS.rules) {
  const { outputFiles } = await build({
    ...(source === undefined ? { entryPoints: [path.join(SHELL, script.entry)] } : { stdin: { contents: source, loader: "ts", resolveDir: SHELL, sourcefile: script.entry } }),
    absWorkingDir: ROOT,
    bundle: true,
    write: false,
    format: "esm",
    target: TARGET,
    charset: "utf8",
    plugins: [onlyRuleModules],
    logLevel: "silent",
  });
  const code = asGlobal(outputFiles[0].text, script);
  assertPure(code, script.globals);
  return code;
}

/** Throws unless `committed` is what src/lib generates now. */
export async function checkShellRules(committed, script = SCRIPTS.rules) {
  if ((committed ?? script.read()) === (await buildShellRules(undefined, script))) return;
  throw new Error(`ios-shell/www/${script.output} is out of date. Run \`npm run build:shell-rules\` and commit the result.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    for (const script of Object.values(SCRIPTS)) {
      if (process.argv.includes("--check")) await checkShellRules(undefined, script);
      else script.write(await buildShellRules(undefined, script));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
