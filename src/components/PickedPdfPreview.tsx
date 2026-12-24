"use client";

import { useEffect, useRef, useState } from "react";
import { pageScale, MAX_PREVIEW_PAGES } from "@/lib/documents/pdfPreviewScale";
import { ensurePromiseWithResolvers } from "@/lib/promiseWithResolvers";

// #942 — a PDF picked on Upload isn't stored yet, so there's no URL of its
// own to frame, and Safari won't draw a PDF framed from a blob: URL under
// the app's CSP (object-src 'none', see inlineView.ts). pdf.js draws the
// pages onto canvases instead, so no browser PDF plugin is involved. The
// library and its worker are fetched when a preview opens, not with the page.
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
      ensurePromiseWithResolvers();
      const pdfjs = await import(/* webpackChunkName: "pdfjs" */ "pdfjs-dist/legacy/build/pdf.mjs");
      const data = await file.arrayBuffer();
      if (cancelled) return;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
        import.meta.url,
      ).toString();
      // useWasm off: the CSP has no 'wasm-unsafe-eval'. The scans that need a
      // decoder (fax-style black and white, JPEG 2000) then use the plain JS
      // ones, which pdf.js loads by name from wasmUrl (public/pdfjs).
      const task = pdfjs.getDocument({ data, useWasm: false, wasmUrl: "/pdfjs/" });
      closeDocument = () => task.destroy();
      const pdf = await task.promise;
      const shown = Math.min(pdf.numPages, MAX_PREVIEW_PAGES);
      const width = Math.max(into.clientWidth, 280);
      const density = Math.min(window.devicePixelRatio || 1, 2);
      for (let number = 1; number <= shown; number++) {
        const page = await pdf.getPage(number);
        if (cancelled) return;
        const viewport = page.getViewport({ scale: pageScale(page.getViewport({ scale: 1 }), width, density) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.className = "mx-auto max-w-full rounded-lg border border-border bg-white";
        canvas.style.width = `${Math.min(width, viewport.width / density)}px`;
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
      // Safari frees a canvas's memory promptly only once it has no size.
      for (const canvas of container.querySelectorAll("canvas")) {
        canvas.width = 0;
        canvas.height = 0;
      }
      container.replaceChildren();
    };
  }, [file, filename]);

  return (
    // Focusable, so the pages can be scrolled from the keyboard (Safari doesn't focus a scroll area by itself).
    <div
      role="group"
      aria-label={`Pages of ${filename}`}
      tabIndex={0}
      className="max-h-[70vh] w-full self-start overflow-auto"
    >
      <p role="status" className="text-center text-sm text-muted empty:hidden">
        {state === "loading" && "Loading preview…"}
        {state === "error" && "Couldn't load a preview for this file."}
      </p>
      <div ref={pagesRef} className="space-y-3" />
      {hiddenPages > 0 && (
        <p className="mt-3 text-center text-sm text-muted">
          Showing the first {MAX_PREVIEW_PAGES} pages. {hiddenPages} more {hiddenPages === 1 ? "page is" : "pages are"} in the file.
        </p>
      )}
    </div>
  );
}
