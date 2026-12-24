import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { POPULAR_CURRENCIES } from "@/lib/currencyCodes";

// #818: the phone shell suggests a common currency from the phone's region. The
// list itself is checked in currencies.test.ts.
const app = readFileSync(path.join(__dirname, "..", "..", "ios-shell", "www", "app.js"), "utf8");

function shellObject(name: string): Record<string, string> {
  const body = new RegExp(`^const ${name} = \\{\\n([\\s\\S]*?)^\\};`, "m").exec(app)?.[1];
  if (!body) throw new Error(`app.js has no ${name}`);
  return Object.fromEntries([...body.matchAll(/^ {2}(\w+): "([^"]*)",$/gm)].map((match) => [match[1], match[2]]));
}

describe("the phone shell's common currencies", () => {
  it("each have at least one region that suggests them, and no other currency does", () => {
    const suggested = Object.keys(shellObject("CURRENCY_REGIONS"));
    expect(suggested).toEqual([...POPULAR_CURRENCIES]);
    const regions = Object.values(shellObject("CURRENCY_REGIONS")).flatMap((list) => list.split(" "));
    expect(new Set(regions).size).toBe(regions.length);
    expect(regions.filter((region) => !/^[A-Z]{2}$/.test(region))).toEqual([]);
  });
});
