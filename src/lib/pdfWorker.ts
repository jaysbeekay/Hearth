// The Upload PDF preview's worker (#942, PickedPdfPreview.tsx): pdf.js's own
// worker, started after Promise.withResolvers is added where it's missing. A
// worker has its own globals, so adding it on the page doesn't reach here,
// and pdf.js's worker calls it unguarded (Safari has it only from 17.4).
// Imports run in order, so the first line must stay first.
import "@/lib/promiseWithResolversGlobal";
import "pdfjs-dist/legacy/build/pdf.worker.mjs";
