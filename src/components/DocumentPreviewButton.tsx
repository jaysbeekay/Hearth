"use client";

import { useState } from "react";
import { Eye } from "lucide-react";
import { DocumentPreviewModal, isPreviewable } from "@/components/DocumentPreviewModal";
import { buttonClass } from "@/lib/ui";

// The Document list's preview (#397): the button and its modal, so the list
// itself can stay a server component. Nothing for a file the browser can't
// show.
export function DocumentPreviewButton({
  documentId,
  href,
  filename,
  mimeType,
  typeLabel,
  ownerName,
  file,
  labelled = false,
}: {
  /** For the modal's Share (#374). */
  documentId?: string;
  /** The file's URL; unused when `file` is given. */
  href?: string;
  filename: string;
  mimeType: string;
  /** For the preview image's alt text (#617). */
  typeLabel?: string | null;
  ownerName?: string | null;
  /** A file still on this device (Upload documents), shown without a download. */
  file?: Blob;
  /** #942 — a worded "View document" button for the review cards, instead of the list's icon. */
  labelled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!isPreviewable(mimeType)) return null;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
        aria-label={labelled ? `View document ${filename}` : `Preview ${filename}`}
        className={labelled ? buttonClass("secondary", {}, "shrink-0") : buttonClass("quiet", { icon: true }, "text-muted")}
      >
        <Eye size={16} aria-hidden />
        {labelled && "View document"}
      </button>
      {open && (
        <DocumentPreviewModal
          doc={{ id: documentId, filename, mimeType, downloadHref: href ?? "", typeLabel, ownerName, file }}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
