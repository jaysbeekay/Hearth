import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BackLink, BackLinkProvider, TopBarBackLink } from "@/components/BackLink";
import { TopBar } from "@/components/TopBar";

// #816: what the server sends. e2e/specs/68-phone-back.spec.ts covers the rest.
describe("BackLink", () => {
  it("is a named link the stylesheet can find, hidden on phones", () => {
    const html = renderToStaticMarkup(createElement(BackLinkProvider, null, createElement(BackLink, { href: "/products", label: "Warranties" })));
    expect(html).toContain('href="/products"');
    expect(html).toContain("data-back-link");
    expect(html).toMatch(/class="hidden [^"]*md:inline-flex"/);
    expect(html.replace(/<[^>]*>/g, "")).toBe("Back to Warranties");
  });

  it("adds nothing to the top bar on a page without one", () => {
    expect(renderToStaticMarkup(createElement(TopBarBackLink))).toBe("");
    const bar = renderToStaticMarkup(createElement(BackLinkProvider, null, createElement(TopBar)));
    expect(bar).toContain("Hearth");
    expect(bar).not.toContain("<a ");
  });
});
