"use client";

import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";
import dynamic from "next/dynamic";
import { DocumentShareButton } from "@/components/DocumentShareButton";
import { getOfflineDocument } from "@/lib/offlineDocuments";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import { documentPreviewAlt, isPreviewable } from "@/lib/documents/documentList";
import { inlineViewHref } from "@/lib/documents/inlineView";
import { overlayClass, buttonClass } from "@/lib/ui";

// pdf.js is large, so it's fetched when an unsaved PDF's preview opens, not with the page.
const PickedPdfPreview = dynamic(
  () => import("@/components/PickedPdfPreview").then((m) => m.PickedPdfPreview),
  { ssr: false, loading: () => <p className="text-sm text-muted">Loading preview…</p> },
);

export interface PreviewableDoc {
  /** The Document's id, for Share (#374); absent for an Inbox file, which can't be shared. */
  id?: string;
  filename: string;
  mimeType: string;
  downloadHref: string;
  /** The Document's type (Invoice, Photo…), for the image's alt text (#617). */
  typeLabel?: string | null;
  /** The record the Document belongs to, for the image's alt text (#617). */
  ownerName?: string | null;
  /** A file picked on Upload and not saved yet (#942): previewed from itself, with no Download. */
  file?: Blob;
}

export { isPreviewable };

export function DocumentPreviewModal({
  doc,
  onClose,
}: {
  doc: PreviewableDoc;
  onClose: () => void;
}) {
  const online = useOnlineStatus();
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const isPdf = doc.mimeType === "application/pdf";
  // Online, a PDF is framed straight from its own URL (inlineView.ts):
  // Safari won't draw one from a blob: URL under the app's CSP.
  const framesUrl = online && isPdf && !doc.file;
  const [frameReady, setFrameReady] = useState(false);

  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;

    async function load() {
      // Start over each time: a connection that drops and comes back must
      // not leave the last attempt's error (or frame) behind.
      setError(false);
      setFrameReady(false);
      setObjectUrl(null);

      // A picked file is already here, with no stored copy to frame yet. A
      // photo is shown from a blob: URL; a PDF is drawn by PickedPdfPreview,
      // since Safari won't draw one framed from a blob: URL (inlineView.ts).
      if (doc.file) {
        if (isPdf) return;
        url = URL.createObjectURL(doc.file);
        setObjectUrl(url);
        return;
      }

      // A framed URL can't report a failure to the page, so ask first: a
      // missing file (404) or an expired session (redirect to /login, which
      // refuses to be framed) shows the message below instead of an error
      // page inside the dialog. If the server can't be reached at all, fall
      // through to the fetch below, which the service worker can answer
      // from a copy it cached the last time this file was opened.
      if (framesUrl) {
        let res: Response | null = null;
        try {
          res = await fetch(inlineViewHref(doc.downloadHref), { method: "HEAD" });
        } catch {
          // Unreachable: try the cached copy below.
        }
        if (cancelled) return;
        if (res) {
          if (res.ok && !res.redirected) setFrameReady(true);
          else setError(true);
          return;
        }
      }

      // Offline: only the explicitly-downloaded blob is available — there's
      // no network fallback to try.
      if (!online) {
        const cached = await getOfflineDocument(doc.downloadHref);
        if (cancelled) return;
        if (!cached) {
          setError(true);
          return;
        }
        url = URL.createObjectURL(cached.blob);
        setObjectUrl(url);
        return;
      }

      try {
        const res = await fetch(doc.downloadHref);
        if (!res.ok) throw new Error("Failed to load preview");
        const blob = await res.blob();
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setObjectUrl(url);
      } catch {
        if (!cancelled) setError(true);
      }
    }

    load();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [doc.downloadHref, doc.file, isPdf, online, framesUrl]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 overlay-inset"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-label={`Preview of ${doc.filename}`}
        aria-modal="true"
        className={overlayClass("flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden")}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{doc.filename}</span>
          {/* #374 — the same Share and Download as the Document's row. */}
          {doc.id && (
            <DocumentShareButton
              documentId={doc.id}
              href={doc.downloadHref}
              filename={doc.filename}
              mimeType={doc.mimeType}
              labelled
            />
          )}
          {!doc.file && (
            <a href={doc.downloadHref} download={doc.filename} className={buttonClass("secondary")}>
              <Download size={16} aria-hidden />
              Download
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preview"
            className={buttonClass("quiet", { icon: true }, "shrink-0 text-muted")}
          >
            <X size={16} />
          </button>
        </div>
        <div className="flex flex-1 items-center justify-center overflow-auto bg-hover p-4">
          {error ? (
            <p className="text-sm text-muted">Couldn&apos;t load a preview for this file.</p>
          ) : framesUrl && frameReady ? (
            <iframe
              src={inlineViewHref(doc.downloadHref)}
              title={doc.filename}
              className="h-[70vh] w-full border-0"
            />
          ) : doc.file && isPdf ? (
            <PickedPdfPreview file={doc.file} filename={doc.filename} />
          ) : !objectUrl ? (
            <p className="text-sm text-muted">Loading preview…</p>
          ) : isPdf ? (
            // #229 — <embed type="application/pdf"> is blocked by the app's
            // CSP (object-src 'none', deliberate). Offline, or with the
            // server unreachable, there's only a cached copy, so it's framed
            // over a blob: URL. Chrome and Firefox draw that; Safari doesn't
            // (see inlineView.ts).
            <iframe src={objectUrl} title={doc.filename} className="h-[70vh] w-full border-0" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- blob: URL, not an optimizable remote image
            <img src={objectUrl} alt={documentPreviewAlt(doc)} className="max-h-[70vh] max-w-full object-contain" />
          )}
        </div>
      </div>
    </div>
  );
}
