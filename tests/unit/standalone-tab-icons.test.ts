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

const shapes = (markup: string) =>
  [...markup.matchAll(/<(path|rect|circle) ([^>]*?)\s*\/?>/g)].map(([, tag, attributes]) => [
    tag,
    ...[...attributes.matchAll(/[\w-]+="[^"]*"/g)].map((m) => m[0]).sort(),
  ]);

describe("standalone tab icons", () => {
  it.each(["Dashboard", "Contracts", "Warranties", "Documents", "More"])("%s matches the web's icon", (label) => {
    const button = [...html.matchAll(/<button class="nav-item"[\s\S]*?<\/button>/g)]
      .map((m) => m[0])
      .find((b) => b.replace(/<[^>]*>/g, "").trim() === label);
    const expected = shapes(renderToStaticMarkup(createElement(webIcons[label])));
    expect(expected.length).toBeGreaterThan(0);
    expect(shapes(button ?? "")).toEqual(expected);
  });
});
