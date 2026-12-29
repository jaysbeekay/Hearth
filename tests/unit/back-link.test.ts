import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BackLink, BackLinkProvider, releaseBack } from "@/components/BackLink";
import { TopBar } from "@/components/TopBar";

// #816. e2e/specs/68-phone-back.spec.ts covers what happens in the browser.
describe("BackLink", () => {
  it("is a visible link in the server's markup, with the logo in the bar", () => {
    const html = renderToStaticMarkup(
      createElement(BackLinkProvider, null, createElement(TopBar), createElement(BackLink, { href: "/products", label: "Warranties" })),
    );
    expect(html).toContain('href="/products"');
    expect(html).toContain("Back to Warranties</a>");
    expect(html).not.toContain("max-md:hidden");
    expect(html).toContain(">Hearth</span>");
  });

  it("leaves the top bar alone when another BackLink has taken it over", () => {
    const second = { id: "second", href: "/contracts", label: "Contracts" };
    expect(releaseBack("first")(second)).toBe(second);
    expect(releaseBack("second")(second)).toBeNull();
    expect(releaseBack("first")(null)).toBeNull();
  });
});
