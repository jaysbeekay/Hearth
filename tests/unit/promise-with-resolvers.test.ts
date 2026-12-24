import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ensurePromiseWithResolvers } from "@/lib/promiseWithResolvers";

describe("ensurePromiseWithResolvers (#942)", () => {
  it("adds withResolvers where the browser lacks it", async () => {
    class OldPromise<T> extends Promise<T> {}
    Object.defineProperty(OldPromise, "withResolvers", { value: undefined, configurable: true, writable: true });
    ensurePromiseWithResolvers(OldPromise as PromiseConstructor);

    const kept = OldPromise.withResolvers<number>();
    expect(kept.promise).toBeInstanceOf(OldPromise);
    kept.resolve(7);
    await expect(kept.promise).resolves.toBe(7);

    const broken = OldPromise.withResolvers<number>();
    broken.reject(new Error("no"));
    await expect(broken.promise).rejects.toThrow("no");
  });

  it("leaves the browser's own alone", () => {
    const own = Promise.withResolvers;
    ensurePromiseWithResolvers();
    expect(Promise.withResolvers).toBe(own);
  });
});

// pdf.js loads these by fixed name from wasmUrl, so they are copies in
// public/pdfjs. A dependency bump that changes them must bring new copies.
describe("public/pdfjs scan decoders (#942)", () => {
  it.each(["jbig2_nowasm_fallback.js", "openjpeg_nowasm_fallback.js"])("%s matches the installed pdfjs-dist", (name) => {
    const served = readFileSync(`public/pdfjs/${name}`);
    const installed = readFileSync(`node_modules/pdfjs-dist/wasm/${name}`);
    expect(served.equals(installed)).toBe(true);
  });
});
