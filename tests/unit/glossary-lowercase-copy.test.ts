import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// #807 — GLOSSARY.md capitalises its terms, and code comments follow it, but
// people read plain sentences: "No reminder is scheduled", not "No Reminder
// is scheduled". As in glossary-item-copy.test.ts, only string literals,
// template text and JSX text are checked, so comments and identifiers are
// exempt by construction, and so are console.* logs.

const ROOT = path.resolve(__dirname, "../..");

// The glossary's ordinary words. Names of places in the app (Inbox, Needs
// attention, Upcoming, Spending) keep their capital.
const TERM =
  "(?:Items?|Brands?|Warrant(?:y|ies)|Propert(?:y|ies)|Vehicles?|Contracts?|Terms?|Tenanc(?:y|ies)|Trips?|Portfolios?|Holdings?|Trades?|Documents?|Reminders?|Phone reminders?|(?:Service|Maintenance) records?|Rental statements?|Notice deadlines?|Cost reviews?|Categor(?:y|ies)|Due entr(?:y|ies)|Due|Overdue|Expired|Ended|Lapsed|Archived|Cancelled|Snoozed)";
// The name of a place, not the thing: "The Vehicles module", "the Documents folder".
const PLACE = "(?! (?:module|folder|page)\\b)";
const MID_SENTENCE = new RegExp(`[A-Za-z0-9,;)}] ${TERM}\\b${PLACE}`);
// After a value or an element: `${count} Items`, <b>2</b> Items.
const AFTER_VALUE = new RegExp(`^ ${TERM}\\b${PLACE}`);

// Text a language model reads, not people, and the internal errors of a data move.
const EXEMPT = [
  "src/lib/mcp/",
  "src/lib/chat/tools.ts",
  "src/lib/ai/untrustedContent.ts",
  "src/lib/domainQueries.ts",
  "src/lib/items/cutoverReadiness.ts",
  "src/lib/items/syncLegacyDocument.ts",
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx|js)$/.test(entry.name))
    .map((entry) => path.relative(ROOT, path.join(entry.parentPath, entry.name)))
    .filter((file) => !file.startsWith("src/generated/") && !EXEMPT.some((prefix) => file.startsWith(prefix)));
}

/** A log line: console.warn(...). */
function isLogged(node: ts.Node): boolean {
  for (let n: ts.Node | undefined = node; n; n = n.parent) {
    if (ts.isCallExpression(n) && /^console\./.test(n.expression.getText())) return true;
  }
  return false;
}

/** The text of a node, on one line, and whether something comes before it in its sentence. */
function copyOf(node: ts.Node): { text: string; follows: boolean } | null {
  const oneLine = (text: string) => text.replace(/\s+/g, " ");
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node)) {
    return { text: oneLine(node.text), follows: false };
  }
  if (ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) return { text: oneLine(node.text), follows: /^ \S/.test(node.text) };
  if (ts.isJsxText(node)) {
    const siblings = ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent) ? node.parent.children : [];
    return { text: oneLine(node.text), follows: siblings[0] !== node && /^ \S/.test(node.text) };
  }
  return null;
}

/** Every piece of copy with a glossary capital mid-sentence, as "line: text". */
export function offendingCopy(source: string, fileName: string): string[] {
  const kind = fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : fileName.endsWith(".js") ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const copy = copyOf(node);
    if (copy && (MID_SENTENCE.test(copy.text) || (copy.follows && AFTER_VALUE.test(copy.text))) && !isLogged(node)) {
      found.push(`${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${copy.text.trim().slice(0, 100)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("glossary terms are lowercase mid-sentence (#807)", () => {
  it.each([
    ["the web app", path.join(ROOT, "src")],
    ["the phone shell", path.join(ROOT, "ios-shell", "www")],
  ])("%s has no glossary capital in the middle of a sentence", (_name, dir) => {
    const problems = sourceFiles(dir).flatMap((file) =>
      offendingCopy(readFileSync(path.join(ROOT, file), "utf8"), file).map((hit) => `${file}:${hit}`),
    );
    expect(problems).toEqual([]);
    // Parses every source file, which a slow CI runner can't do in the default 5 s.
  }, 60_000);

  it("catches one in a string, a template, JSX text, and after a value", () => {
    const fixture = [
      'const a = "No Reminder is scheduled for this date.";',
      "const b = `Attached to the Contract ${name}`;",
      "const c = `${count} Documents`;",
      "const d = <p>No Items yet</p>;",
      "const e = <p>{count} Vehicles</p>;",
    ].join("\n");
    expect(offendingCopy(fixture, "fixture.tsx").map((hit) => hit.split(":")[0])).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("leaves sentence starts, labels, place names, comments, identifiers and logs alone", () => {
    const fixture = [
      "// No Reminder is scheduled, and the Contract is Due",
      'const a = "Reminders are on. Documents stay here.";',
      'const b = "The Vehicles module is off. Find it in Needs attention.";',
      "const noContract = Contract;",
      'console.warn("no Contract for %s", id);',
      "const c = <p><b>1</b>\n  Reminders are on</p>;",
      "const d = `${a} · Category: ${b}`;",
    ].join("\n");
    expect(offendingCopy(fixture, "fixture.tsx")).toEqual([]);
  });
});
