import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import RootError from "@/app/error";
import SetupPage from "@/app/setup/page";

// #837: Setup and the root error page can't be reached by the axe spec (Setup
// closes once there's a user), so their landmarks are checked here.
vi.mock("next/headers", () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { count: () => Promise.resolve(0) } } }));
vi.mock("@/lib/actions/auth", () => ({ setupAdmin: vi.fn() }));

const count = (html: string, pattern: RegExp) => html.match(pattern)?.length ?? 0;

describe("pages outside the app layout", () => {
  it("Setup has one main, one h1 and a label for every field", async () => {
    const html = renderToStaticMarkup(await SetupPage());
    expect(count(html, /<main\b/g)).toBe(1);
    expect(count(html, /<h1\b/g)).toBe(1);
    const fields = [...html.matchAll(/<(?:input|select)[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
    expect(fields).toEqual(expect.arrayContaining(["name", "email", "password", "currency"]));
    for (const id of fields) expect(html).toContain(`<label for="${id}"`);
  });

  it("the root error page has one main and one h1", () => {
    const html = renderToStaticMarkup(createElement(RootError, { error: new Error("Broken"), reset: () => undefined }));
    expect(count(html, /<main\b/g)).toBe(1);
    expect(count(html, /<h1\b/g)).toBe(1);
  });
});
