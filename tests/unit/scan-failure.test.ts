import { describe, expect, it } from "vitest";
import { keepTyped, scanFailureMessage } from "@/lib/documents/scanFailure";

const refused = (retryAfter?: string) =>
  scanFailureMessage({ status: 429, headers: new Headers(retryAfter ? { "Retry-After": retryAfter } : {}) });

describe("a scan that failed (#827)", () => {
  it.each([
    ["1", "in about a minute"],
    ["61", "in about 2 minutes"],
    ["300", "in about 5 minutes"],
    ["3600", "in about an hour"],
    ["80000", "in about 23 hours"],
  ])("says when to scan again after a refusal of %s seconds", (seconds, when) => {
    expect(refused(seconds)).toContain(`too many documents were scanned just now. Scan again ${when},`);
  });

  it("copes with a refusal that doesn't say when", () => {
    expect(refused()).toContain("Scan again shortly,");
    expect(refused("soon")).toContain("Scan again shortly,");
  });

  it("says any other failure is a failure, with or without an answer", () => {
    const failed = "Couldn't scan this document. Scan again, or fill in the fields yourself.";
    expect(scanFailureMessage({ status: 500, headers: new Headers() })).toBe(failed);
    expect(scanFailureMessage()).toBe(failed);
  });

  it("keeps what was typed when a repeat scan answers, and doesn't call it auto-filled", () => {
    const untouched = { title: "scan-1", provider: "", category: "OTHER", cost: "" };
    expect(
      keepTyped(
        { ...untouched, provider: "Typed Energy" },
        untouched,
        { title: "Power plan", provider: "Scanned Energy", category: "OTHER", cost: "45" },
        { title: true, provider: true, cost: true },
      ),
    ).toEqual({
      values: { title: "Power plan", provider: "Typed Energy", category: "OTHER", cost: "45" },
      autoFilled: { title: true, provider: false, cost: true },
    });
  });

  it("replaces what the last scan filled in, and keeps what was typed over it (#798)", () => {
    const untouched = { title: "scan-1", provider: "", cost: "" };
    const { values } = keepTyped(
      { title: "Old title", provider: "Typed Energy", cost: "40" },
      untouched,
      { title: "New title", provider: "Scanned Energy", cost: "45" },
      { title: true, provider: true, cost: true },
      { title: true, provider: false, cost: true },
    );
    expect(values).toEqual({ title: "New title", provider: "Typed Energy", cost: "45" });
  });

  it("keeps a field the person cleared blank, but fills one the last scan left blank (#798)", () => {
    const untouched = { title: "scan-1", provider: "", cost: "" };
    expect(
      keepTyped(
        { title: "Old title", provider: "", cost: "" },
        untouched,
        { title: "New title", provider: "Wrong Energy", cost: "45" },
        { title: true, provider: true, cost: true },
        { title: true, provider: false },
      ),
    ).toEqual({
      values: { title: "New title", provider: "", cost: "45" },
      autoFilled: { title: true, provider: false, cost: true },
    });
  });

  it("keeps an edit that matches the field's starting value (#798)", () => {
    const untouched = { label: "scan-1", category: "OTHER" };
    expect(
      keepTyped(
        { label: "scan-1", category: "OTHER" },
        untouched,
        { label: "Scanned label", category: "APPLIANCE" },
        { label: true, category: true },
        { label: false, category: false },
      ),
    ).toEqual({ values: untouched, autoFilled: { label: false, category: false } });
  });
});
