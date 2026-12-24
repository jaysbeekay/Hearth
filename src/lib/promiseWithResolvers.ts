// pdf.js (the Upload PDF preview, #942) calls Promise.withResolvers, which
// Safari has only from 17.4. Older iPhones can't update past their last
// iOS, so the preview adds it where it's missing instead of failing there.
export function ensurePromiseWithResolvers(target: PromiseConstructor = Promise): void {
  if (typeof target.withResolvers === "function") return;
  Object.defineProperty(target, "withResolvers", {
    configurable: true,
    writable: true,
    value: function withResolvers<T>(this: PromiseConstructor) {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new this<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    },
  });
}
