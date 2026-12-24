"use client";

import { useState } from "react";
import { Eye } from "lucide-react";
import { DocumentPreviewModal, isPreviewable } from "@/components/DocumentPreviewModal";
import { buttonClass } from "@/lib/ui";

// The Document list's preview (#397): the button and its modal, so the list
// itself can stay a server component. Nothing for a file the browser can't
// show. The Upload and Inbox review cards use it as "View document" (#942),
// so the scanned values can be checked without leaving the form.
/** A stored file by its URL, or a photo picked on Upload and not saved yet (#942). */
type PreviewSource = { href: string; file?: never } | { file: File; href?: never };

export function DocumentPreviewButton({
  documentId,
  href,
  filename,
  mimeType,
  typeLabel,
  ownerName,
  file,
  label,
}: PreviewSource & {
  /** For the modal's Share (#374). */
  documentId?: string;
  /** Shown beside the icon; without it the button is the bare icon. */
  label?: string;
  filename: string;
  mimeType: string;
  /** For the preview image's alt text (#617). */
  typeLabel?: string | null;
  ownerName?: string | null;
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
        aria-label={label ? `${label}: ${filename}` : `Preview ${filename}`}
        className={label ? buttonClass("secondary") : buttonClass("quiet", { icon: true }, "text-muted")}
      >
        <Eye size={16} aria-hidden={label ? true : undefined} />
        {label}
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
