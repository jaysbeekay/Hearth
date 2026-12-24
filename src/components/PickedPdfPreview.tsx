"use client";

import { useEffect, useRef, useState } from "react";

/** Pages drawn at most: a long PDF would otherwise hold a canvas per page in memory. */
export const MAX_PREVIEW_PAGES = 20;

// #942 — a PDF picked on Upload isn't stored yet, so there's no URL of its
// own to frame, and Safari won't draw a PDF framed from a blob: URL under
// the app's CSP (object-src 'none', see inlineView.ts). pdf.js draws the
// pages onto canvases instead, so no browser PDF plugin is involved. The
// library and its worker are fetched only when a preview opens.
export function PickedPdfPreview({ file, filename }: { file: Blob; filename: string }) {
  const pagesRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [hiddenPages, setHiddenPages] = useState(0);

  useEffect(() => {
    const container = pagesRef.current;
    if (!container) return;
    let cancelled = false;
    let closeDocument: (() => Promise<void>) | undefined;

    async function draw(into: HTMLDivElement) {
      // The legacy build, for the older Safari versions on phones that can't update.
      const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
      // useWasm off: the CSP has no 'wasm-unsafe-eval', and the JS decoders do.
      const task = pdfjs.getDocument({ data: await file.arrayBuffer(), useWasm: false });
      if (cancelled) {
        void task.destroy();
        return;
      }
      closeDocument = () => task.destroy();
      const pdf = await task.promise;
      const shown = Math.min(pdf.numPages, MAX_PREVIEW_PAGES);
      const width = Math.max(into.clientWidth, 280);
      const density = Math.min(window.devicePixelRatio || 1, 2);
      for (let number = 1; number <= shown; number++) {
        const page = await pdf.getPage(number);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: (width / page.getViewport({ scale: 1 }).width) * density });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.className = "w-full rounded-lg border border-border bg-white";
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `Page ${number} of ${filename}`);
        await page.render({ canvas, viewport }).promise;
        if (cancelled) return;
        into.append(canvas);
        setState("ready");
      }
      setHiddenPages(pdf.numPages - shown);
    }

    draw(container).catch(() => {
      if (!cancelled) setState("error");
    });
    return () => {
      cancelled = true;
      void closeDocument?.();
      container.replaceChildren();
    };
  }, [file, filename]);

  return (
    <div className="max-h-[70vh] w-full self-start overflow-auto">
      {state === "loading" && <p className="text-center text-sm text-muted">Loading preview…</p>}
      {state === "error" && <p className="text-center text-sm text-muted">Couldn&apos;t load a preview for this file.</p>}
      <div ref={pagesRef} className="space-y-3" />
      {hiddenPages > 0 && (
        <p className="mt-3 text-center text-sm text-muted">
          Showing the first {MAX_PREVIEW_PAGES} pages. {hiddenPages} more {hiddenPages === 1 ? "page is" : "pages are"} in the file.
        </p>
      )}
    </div>
  );
}
