import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildShellRules, checkShellRules, SCRIPTS } from "../../scripts/build-shell-rules.mjs";

// ADR 0010: the phone app's rules are generated from src/lib.
const read = (script: string) => readFileSync(path.join(__dirname, "../../ios-shell/www", script), "utf8");
const committed = read("rules.js");

describe("the phone app's generated rules", () => {
  it("are up to date", async () => {
    await expect(checkShellRules(committed)).resolves.toBeUndefined();
  });

  it("fail the check when the committed script differs", async () => {
    await expect(checkShellRules(committed.replace("Cancel by", "Cancel before"))).rejects.toThrow("npm run build:shell-rules");
  });

  // #1205: the reminder scheduler, generated the same way into a script of its own.
  it("are joined by an up-to-date reminder scheduler, which may use a timer and nothing else of the page", async () => {
    await expect(checkShellRules(read("reminders.js"), SCRIPTS.reminders)).resolves.toBeUndefined();
    await expect(checkShellRules(`${read("reminders.js")} `, SCRIPTS.reminders)).rejects.toThrow("reminders.js is out of date");
    await expect(buildShellRules("export const wait = () => setTimeout(() => {}, 1);")).rejects.toThrow("setTimeout");
    await expect(buildShellRules('export const load = () => fetch("/");', SCRIPTS.reminders)).rejects.toThrow("fetch");
  });

  it("load as one global object", () => {
    const rules = new Function(`${committed}; return HearthRules;`)();
    expect(rules.addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("load without Intl.supportedValuesOf, which Android WebView 93 doesn't have", () => {
    const rules = new Function("Intl", `${committed}; return HearthRules;`)({ Locale: Intl.Locale, NumberFormat: Intl.NumberFormat });
    expect(rules.suggestedCurrency("en-ZA")).toBe("ZAR");
    expect(rules.OTHER_CURRENCIES).toContain("PLN");
  });

  it("keep their name when a module has a private function of the same name", async () => {
    const entry = 'export { addDays } from "@/lib/duePolicy";\nconst dayOf = () => "own";\nexport { dayOf, dayOf as alias };';
    const rules = new Function(`${await buildShellRules(entry)}; return HearthRules;`)();
    expect([rules.dayOf(), rules.alias(), rules.addDays("2026-12-31", 1)]).toEqual(["own", "own", "2027-01-01"]);
  });

  it("are loaded by the page before the app's own script", () => {
    const html = readFileSync(path.join(__dirname, "../../ios-shell/www/index.html"), "utf8");
    const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map((match) => match[1]);
    for (const script of ["rules.js", "reminders.js"]) {
      expect(scripts).toContain(script);
      expect(scripts.indexOf(script)).toBeLessThan(scripts.indexOf("app.js"));
    }
  });

  it.each([
    ["the database client", 'export { prisma } from "@/lib/prisma";', "generated/prisma"],
    ["the database, through another module", 'export { limitDeviceReminders } from "@/lib/notifications/deviceReminders";', "generated/prisma"],
    ["a Node built-in", 'export { encryptSecret } from "@/lib/crypto";', "crypto"],
    ["a Next.js module", 'export { after } from "next/server";', "next/server"],
    ["an npm package", 'export { z } from "zod";', "zod"],
    ["the environment", 'export { env } from "@/lib/env";', "process"],
    ["the network", 'export const load = () => fetch("/");', "fetch"],
    ["the page", 'export const wide = () => typeof window !== "undefined";', "window"],
    ["eval", 'export const run = (code: string) => new Function(code);', "Function"],
  ])("can't include %s", async (_name, entry, named) => {
    await expect(buildShellRules(entry)).rejects.toThrow(named);
  });
});
