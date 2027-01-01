import { describe, expect, it } from "vitest";
import { chosenInboxFileGroup } from "@/lib/documents/inboxFileKinds";

// #1092 — the picker's record list follows the parent actually chosen.
const car = { label: "Car", records: [{ id: "s1", label: "Service · 1 Jan 2026" }] };
const ute = { label: "Ute", records: [{ id: "s2", label: "Service · 1 Jan 2026" }] };

describe("chosenInboxFileGroup", () => {
  it("offers no records while several parents are listed and none is chosen", () => {
    expect(chosenInboxFileGroup([car, ute], "")).toBeUndefined();
  });

  it("offers the chosen parent's records", () => {
    expect(chosenInboxFileGroup([car, ute], "0")).toBe(car);
    expect(chosenInboxFileGroup([car, ute], "1")).toBe(ute);
  });

  it("needs no choice when there is one parent", () => {
    expect(chosenInboxFileGroup([car], "")).toBe(car);
  });

  it("offers nothing for a parent that isn't listed", () => {
    expect(chosenInboxFileGroup([car, ute], "2")).toBeUndefined();
    expect(chosenInboxFileGroup([], "")).toBeUndefined();
  });
});
