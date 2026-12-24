// #836 — who a record says added it.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RecordMeta } from "@/components/RecordMeta";

const at = new Date("2026-01-02T03:04:05.000Z");
const text = (creatorRemoved: boolean) =>
  renderToStaticMarkup(createElement(RecordMeta, { createdByName: "Alex", creatorRemoved, createdAt: at, updatedAt: at }));

describe("RecordMeta", () => {
  it("names the member who added the record", () => {
    expect(text(false)).toContain("Added by Alex on");
  });

  it("says a former member once they've gone, not who holds the record now", () => {
    expect(text(true)).toContain("Added by a former member on");
    expect(text(true)).not.toContain("Alex");
  });
});
