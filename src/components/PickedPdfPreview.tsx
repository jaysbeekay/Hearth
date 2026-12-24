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
  const [drawn, setDrawn] = useState(0);
  const [failed, setFailed] = useState(false);
  const [hiddenPages, setHiddenPages] = useState(0);

  useEffect(() => {
    const container = pagesRef.current;
    if (!container) return;
    let cancelled = false;
    let close: (() => void) | undefined;

    async function draw(into: HTMLDivElement) {
      ensurePromiseWithResolvers();
      const pdfjs = await import(/* webpackChunkName: "pdfjs" */ "pdfjs-dist/legacy/build/pdf.mjs");
      const data = await file.arrayBuffer();
      if (cancelled) return;
      // pdf.js's worker behind our own entry, which adds Promise.withResolvers
      // there too (pdfWorker.ts). A worker that fails to start would leave
      // "Loading preview…" up for good, so its error ends the preview.
      const thread = new Worker(/* webpackChunkName: "pdfjs-worker" */ new URL("../lib/pdfWorker.ts", import.meta.url), {
        type: "module",
      });
      const failed = new Promise<never>((_, reject) => {
        thread.addEventListener("error", () => reject(new Error("The PDF worker failed")));
      });
      const worker = pdfjs.PDFWorker.create({ port: thread });
      // useWasm off: the CSP has no 'wasm-unsafe-eval'. The scans that need a
      // decoder (fax-style black and white, JPEG 2000) then use the plain JS
      // ones, which pdf.js loads by name from wasmUrl (scripts/copy-pdfjs-assets.mjs).
      const task = pdfjs.getDocument({ data, worker, useWasm: false, wasmUrl: "/pdfjs/" });
      close = () => {
        void task.destroy().finally(() => {
          worker.destroy();
          thread.terminate();
        });
      };
      await Promise.race([drawPages(pdfjs, task, into), failed]);
    }

    async function drawPages(
      pdfjs: typeof import("pdfjs-dist/legacy/build/pdf.mjs"),
      task: ReturnType<typeof pdfjs.getDocument>,
      into: HTMLDivElement,
    ) {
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
        setDrawn(number);
      }
      setHiddenPages(pdf.numPages - shown);
    }

    draw(container).catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      close?.();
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
        {!failed && drawn === 0 && "Loading preview…"}
        {failed && drawn === 0 && "Couldn't load a preview for this file."}
        {/* Pages already drawn stay, so the line must say they aren't the whole file. */}
        {failed && drawn > 0 && `Only the first ${drawn === 1 ? "page" : `${drawn} pages`} could be shown. The rest of this file couldn't be drawn.`}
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
