import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import fixture from "../fixtures/assistant-questions.json";

// What a question to the standalone Assistant asks for
// (ios-shell/www/assistant-questions.js). The shell has no build step, so the
// file is plain script; it exports through module.exports when required here.

type Query = { type: string; from?: string | null; to?: string; subject?: string[] } | null;
const { parseQuestion }: { parseQuestion(question: unknown, today: string): Query } = createRequire(__filename)(
  path.join(__dirname, "..", "..", "ios-shell", "www", "assistant-questions.js"),
);

describe("standalone Assistant questions", () => {
  it.each(fixture.questions)("$question", ({ question, expected }) => {
    expect(parseQuestion(question, fixture.today)).toEqual(expected);
  });

  it("is a search when there is nothing to read", () => {
    for (const nothing of ["", "   ", "?!", null, undefined]) expect(parseQuestion(nothing, fixture.today)).toBeNull();
  });

  it("reads a month as the next one to come, across a year boundary", () => {
    const march = (today: string) => parseQuestion("what ends in March", today);
    expect(march("2026-12-31")).toMatchObject({ from: "2027-03-01", to: "2027-03-31" });
    expect(march("2027-01-01")).toMatchObject({ from: "2027-03-01", to: "2027-03-31" });
    expect(march("2027-03-31")).toMatchObject({ from: "2027-03-01", to: "2027-03-31" });
    expect(march("2027-04-01")).toMatchObject({ from: "2028-03-01", to: "2028-03-31" });
    expect(parseQuestion("what ends next month", "2026-12-31")).toMatchObject({ from: "2027-01-01", to: "2027-01-31" });
    expect(parseQuestion("what ends this week", "2027-01-01")).toMatchObject({ from: "2026-12-28", to: "2027-01-03" });
  });

  it("keeps a month ahead inside a shorter month", () => {
    expect(parseQuestion("what ends in the next month", "2027-01-31")).toMatchObject({ from: "2027-02-01", to: "2027-02-28" });
    expect(parseQuestion("what ends in the next one month", "2027-01-31")).toMatchObject({ from: "2027-01-31", to: "2027-02-28" });
  });

  it("limits how far ahead a question can look", () => {
    expect(parseQuestion("what ends in the next 9999 years", "2027-01-01")).toMatchObject({ to: "2037-01-08" });
    expect(parseQuestion("what ends in the next 9999 weeks", "2027-01-01")).toMatchObject({ to: "2037-01-08" });
  });
});
