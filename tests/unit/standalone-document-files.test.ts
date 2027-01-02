import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// #1220 — on the phone, document bytes are written and read in one place each,
// so they are always encrypted. Any other file read or write in the shell has
// to be one of the calls below.
const source = fs.readFileSync(path.join(__dirname, "..", "..", "ios-shell", "www", "app.js"), "utf8");

const ALLOWED: Record<string, string[]> = {
  // Encrypts, always.
  writeDocumentFile: ["writeFile"],
  // Decrypts, always.
  readDocumentFile: ["readFile"],
  // Reads files as they are on disk, to convert the ones from before encryption.
  readRawDocumentFile: ["readFile"],
  // The backup, already encrypted with its password.
  writeEncryptedBackup: ["writeFile", "appendFile", "appendFile"],
};

describe("standalone document files", () => {
  it("are read and written only through the encrypting helpers", () => {
    const found: Record<string, string[]> = {};
    let current = "";
    for (const line of source.split("\n")) {
      current = /^(?:async )?function (\w+)/.exec(line)?.[1] ?? current;
      for (const [, method] of line.matchAll(/Filesystem\??\.(writeFile|appendFile|readFile|readFileInChunks|copy|downloadFile)\b/g)) (found[current] ??= []).push(method);
    }
    expect(found).toEqual(ALLOWED);
  });

  it("have no other way to reach the Filesystem plugin", () => {
    // Destructuring it, or passing it on, would hide a call from the test above.
    const uses = [...source.matchAll(/(?<![\w"'`/.])Filesystem\b(?!\??\.\w)([^\n]{0,30})/g)].map((match) => match[1]);
    expect(uses.filter((after) => !/^(?:\)| \|\| | = Plugins\.Filesystem)/.test(after))).toEqual([]);
  });
});
