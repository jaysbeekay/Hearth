import { readFileSync } from "node:fs";
import path from "node:path";

const www = path.join(__dirname, "../../ios-shell/www");

/** The phone app's own script, which has no build step, so tests cut functions out of it. */
export const phoneSource = readFileSync(path.join(www, "app.js"), "utf8");

/** The shared rules the phone app loads (ADR 0010), from the generated script. */
export const phoneRules = new Function(`${readFileSync(path.join(www, "rules.js"), "utf8")}; return HearthRules;`)();
const sharedNames = /^const \{\n[\s\S]*?\n\} = window\.HearthRules;$/m.exec(phoneSource)?.[0];

/** Runs `code` from app.js beside the shared rules, as the app loads them, and returns the functions in `names`. */
export function runPhoneCode<T>(code: string, names: string): T {
  if (!sharedNames) throw new Error("the shared rules aren't loaded in ios-shell/www/app.js");
  return new Function("window", `${sharedNames}\n${code}\nreturn { ${names} };`)({ HearthRules: phoneRules }) as T;
}

/** The part of app.js that `pattern` matches. */
export function phoneBlock(pattern: RegExp): string {
  const block = pattern.exec(phoneSource)?.[0];
  if (!block) throw new Error(`${pattern} not found in ios-shell/www/app.js`);
  return block;
}
