import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #946 — user-facing copy says one thing per sentence. An em dash joining a
// statement to its own clarification reads as template copy, so sentences
// under src/app, src/components and src/lib don't use one. The only em dash left is
// the empty-value placeholder: a string or JSX text that is "—" on its own.

const root = path.join(__dirname, "..", "..", "src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "generated" ? [] : sourceFiles(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

/**
 * Blanks out comments, keeping line numbers. `/*` and `//` count only after
 * whitespace, `{` or `(`, so "image/*" and URLs stay. It is a line-level
 * approximation, not a parser: copy that itself contains " //" or " /*" would
 * be blanked too, so don't write either in a user-facing string.
 */
function stripComments(text: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  return text
    .replace(/(^|[\s{(])(\/\*[\s\S]*?\*\/)/g, (_, before: string, comment: string) => before + blank(comment))
    .replace(/(^|\s)(\/\/.*)$/gm, (_, before: string, comment: string) => before + blank(comment));
}

/** Lines that use an em dash in a sentence rather than as a lone empty-value placeholder. */
function emDashSentences(text: string): { line: number; text: string }[] {
  return stripComments(text)
    .replace(/&mdash;|&#8212;|&#x2014;|\\u2014/gi, "—")
    .split("\n")
    .map((line, i) => ({ line: i + 1, text: line }))
    .filter(({ text: line }) => line.replace(/(["'`])—\1|>\s*—\s*</g, "").includes("—"));
}

describe("emDashSentences", () => {
  it("flags an em dash inside a sentence, in a string or JSX text", () => {
    expect(emDashSentences(`const a = "Saved — will sync";\n<p>No items yet — add one</p>`).map((l) => l.line)).toEqual([1, 2]);
  });

  it("catches an escaped em dash too", () => {
    expect(emDashSentences([`<p>a &mdash; b</p>`, `<p>a &#8212; b</p>`, `const s = "a \\u2014 b";`].join("\n"))).toHaveLength(3);
  });

  it("allows the lone placeholder and comments", () => {
    const text = [`const empty = value ?? "—";`, `<td>—</td>`, `{"—"}`, `// a note — fine`, `{/* a note — fine */}`, `/* multi\n line — fine */`].join("\n");
    expect(emDashSentences(text)).toEqual([]);
  });

  it("doesn't take a URL or a glob for a comment", () => {
    expect(emDashSentences(`const u = "https://x.test"; const s = "a — b";`)).toHaveLength(1);
    expect(emDashSentences(`accept="image/*" title="a — b" /> */`)).toHaveLength(1);
  });
});

// Text only a model reads (prompts, tool and MCP descriptions), and a date
// regex that must match an em dash in a scanned document.
const NOT_USER_FACING = [
  path.join("lib", "ai", "untrustedContent.ts"),
  path.join("lib", "chat", "tools.ts"),
  path.join("lib", "mcp", "server.ts"),
  path.join("lib", "documents", "rentalStatementExtraction.ts"),
  path.join("lib", "documents", "textHeuristics.ts"),
];

describe("user-facing copy (#946)", () => {
  it("has no em dash in a sentence under src/app, src/components or src/lib", () => {
    const offenders = ["app", "components", "lib"].flatMap((dir) =>
      sourceFiles(path.join(root, dir))
        .filter((file) => !NOT_USER_FACING.includes(path.relative(root, file)))
        .flatMap((file) =>
          emDashSentences(readFileSync(file, "utf8")).map(({ line, text }) => `${path.relative(root, file)}:${line}: ${text.trim()}`),
        ),
    );
    expect(offenders).toEqual([]);
  });
});
