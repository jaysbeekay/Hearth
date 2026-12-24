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
