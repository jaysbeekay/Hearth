// #819 — Upload's back link returns to the page the member came from.
import { describe, expect, it } from "vitest";
import { uploadBackLink, uploadHref } from "@/lib/uploadOrigin";

describe("uploadBackLink", () => {
  it.each([
    ["/dashboard", "Dashboard"],
    ["/contracts", "Contracts"],
    ["/products", "Warranties"],
    ["/documents", "Documents"],
    ["/documents?view=all", "Documents"],
    ["/documents/inbox", "Inbox"],
  ])("returns to %s, as %s", (from, label) => {
    const param = new URL(uploadHref(from), "http://hearth.invalid").searchParams.get("from");
    expect(uploadBackLink(param)).toEqual({ href: from, label });
  });

  it.each([
    undefined,
    "",
    "https://evil.example/products",
    "//evil.example",
    "/\\evil.example",
    "javascript:alert(1)",
    "/products/../login",
    "/nowhere",
    ["/products", "/contracts"],
  ])("ignores %s and returns to Documents", (from) => {
    expect(uploadBackLink(from)).toEqual({ href: "/documents", label: "Documents" });
  });
});
