import { describe, expect, it } from "vitest";
import { findEmail } from "@/lib/documents/textHeuristics";

// Which address a scan picks out, and when it picks none. An address starts
// where a local part starts and ends where the domain's characters end.

describe("findEmail", () => {
  it.each([
    ["alone", "a@example.com", "a@example.com"],
    ["at the start of the text", "a@example.com is our address", "a@example.com"],
    ["at the start of a later line", "Contact\nb@example.com", "b@example.com"],
    ["after a space", "Email: c@example.com", "c@example.com"],
    ["after a colon", "mailto:d@example.com", "d@example.com"],
    ["in angle brackets", "Acme <e@example.com>", "e@example.com"],
    ["after an accented letter", "éf@example.com", "f@example.com"],
    ["with dots, a plus and a hyphen", "first.last+a-b@my-mail.example.co.uk", "first.last+a-b@my-mail.example.co.uk"],
    ["with a leading mark", "+.-g@example.com", "+.-g@example.com"],
    ["keeping a full stop after it", "Write to h@example.com.", "h@example.com."],
    ["before a comma", "i@example.com, j@example.com", "i@example.com"],
    ["before another @", "k@example.com@x", "k@example.com"],
  ])("reads an address %s", (_, text, expected) => {
    expect(findEmail(text)).toBe(expected);
  });

  it.each([
    ["nothing", ""],
    ["no local part", "@example.com"],
    ["a space for a local part", " @example.com"],
    ["no dot in the domain", "a@localhost"],
    ["nothing after the dot", "a@example."],
    ["a space before the @", "a @example.com"],
  ])("finds none in text with %s", (_, text) => {
    expect(findEmail(text)).toBeUndefined();
  });

  it("goes on to a later address when an earlier one can't be read", () => {
    expect(findEmail("a@localhost b@example.com")).toBe("b@example.com");
    expect(findEmail("a@b@example.com")).toBe("b@example.com");
    expect(findEmail(`${"l".repeat(65)}@example.com b@example.com`)).toBe("b@example.com");
  });

  it("reads each part up to its limit and never cuts a longer one short", () => {
    const local = (length: number) => `${"l".repeat(length)}@example.com`;
    const domain = (length: number) => `a@${"d".repeat(length)}.com`;
    const ending = (length: number) => `a@b.${"e".repeat(length)}`;
    for (const [address, limit] of [[local, 64], [domain, 63], [ending, 190]] as const) {
      expect(findEmail(`x ${address(limit)} y`)).toBe(address(limit));
      expect(findEmail(`x ${address(limit + 1)} y`)).toBeUndefined();
    }
  });
});
