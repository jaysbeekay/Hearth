import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MoreHorizontal, type LucideIcon } from "lucide-react";
import { describe, expect, it } from "vitest";
import { getNavItems } from "@/components/nav-items";

// #814: the standalone app's tab bar draws the same icons as the web's bottom
// bar, copied into index.html because the shell has no build step.
const html = readFileSync("ios-shell/www/index.html", "utf8");
const webIcons: Record<string, LucideIcon> = Object.fromEntries(
  getNavItems(new Set(), false).map((item) => [item.label, item.icon]),
);
webIcons.More = MoreHorizontal;

/** An icon's viewBox and every element drawn in it, attributes sorted. */
function drawing(svg: string) {
  return {
    viewBox: svg.match(/viewBox="([^"]*)"/)?.[1],
    elements: [...svg.matchAll(/<(?!svg)([a-z]+) ([^>]*?)\s*\/?>/g)].map(([, tag, attributes]) => [
      tag,
      ...[...attributes.matchAll(/[\w-]+="[^"]*"/g)].map((m) => m[0]).sort(),
    ]),
  };
}

const shellIcons = new Map(
  [...html.matchAll(/<button class="nav-item"[^>]*>\s*(<svg[\s\S]*?<\/svg>)\s*<span>(\w+)<\/span>\s*<\/button>/g)].map(([, svg, label]) => [label, svg]),
);

describe("standalone tab icons", () => {
  it.each(["Dashboard", "Contracts", "Warranties", "Documents", "More"])("%s matches the web's icon", (label) => {
    const expected = drawing(renderToStaticMarkup(createElement(webIcons[label])));
    expect(expected.elements.length).toBeGreaterThan(0);
    expect(drawing(shellIcons.get(label) ?? "")).toEqual(expected);
  });
});
