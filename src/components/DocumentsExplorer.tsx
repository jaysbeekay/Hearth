"use client";

import { Timestamp } from "@/components/Timestamp";
import { useMemo, useState } from "react";
import Link from "next/link";
import { FileText, Image as ImageIcon, Eye, Upload } from "lucide-react";
import { SelectWrapper, inputClass } from "@/components/SelectWrapper";
import { DocumentLink } from "@/components/DocumentLink";
import { DocumentPreviewModal, isPreviewable } from "@/components/DocumentPreviewModal";
import { DocumentShareButton } from "@/components/DocumentShareButton";
import { ListFilterSheet } from "@/components/ListFilterSheet";
import { documentFileHref, listedDocumentHref } from "@/lib/documents/kinds";

import { cn, humanFileSize } from "@/lib/utils";
import { DOCUMENT_CATEGORIES, DOCUMENT_CATEGORY_LABELS, type DocumentCategory } from "@/lib/documents/categories";
import { buttonClass, emptyStateClass, selectClass, tapAreaClass } from "@/lib/ui";
import { Card } from "@/components/ui/Card";
import { Pill } from "@/components/ui/Pill";
import { uploadHref } from "@/lib/uploadOrigin";

// #374 — a Document attached to a record can be shared, an Item's included
// (#380); an Inbox file (served from its own route) can't.
const shareable = (doc: DocRow) =>
  doc.downloadHref === documentFileHref(doc.id) || doc.downloadHref === listedDocumentHref("ITEM", doc.id);

// #366 — the area a Document belongs to (Contracts, Vehicles…) is "Belongs
// to"; "Document type" is only its category (invoice, manual…).
function documentTypeLabel(category: string | null | undefined): string {
  return category ? DOCUMENT_CATEGORY_LABELS[category as DocumentCategory] ?? category : "Uncategorised";
}

export interface DocRow {
  id: string;
  filename: string;
  size: number;
  uploadedAt: Date;
  mimeType: string;
  type: string;
  category?: string | null;
  parentTitle: string;
  parentHref: string;
  downloadHref: string;
  /** #617 — for the preview image's alt text, matching the record's own Document list. */
  typeLabel?: string | null;
  /** The record the Document belongs to; none for an Inbox file. */
  ownerName?: string | null;
}

type SortKey = "date-desc" | "date-asc" | "name-asc" | "size-desc";

const SORT_LABELS: Record<SortKey, string> = {
  "date-desc": "Newest first",
  "date-asc": "Oldest first",
  "name-asc": "Filename (A–Z)",
  "size-desc": "Largest first",
};

export function DocumentsExplorer({
  docs,
  emptyMessage,
  belongsTo,
  belongsToActive = false,
}: {
  docs: DocRow[];
  /** Shown when a type filter has no matches; null means no documents exist at all. */
  emptyMessage: string | null;
  /** #944 — the page's "Belongs to" chips, for the phone's Filters sheet. */
  belongsTo?: React.ReactNode;
  belongsToActive?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("date-desc");
  const [category, setCategory] = useState<"ALL" | DocumentCategory>("ALL");
  const [preview, setPreview] = useState<DocRow | null>(null);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = q
      ? docs.filter(
          (d) => d.filename.toLowerCase().includes(q) || d.parentTitle.toLowerCase().includes(q),
        )
      : docs;
    const categorized = category === "ALL" ? matched : matched.filter((d) => d.category === category);

    const sorted = [...categorized];
    switch (sort) {
      case "date-asc":
        sorted.sort((a, b) => a.uploadedAt.getTime() - b.uploadedAt.getTime());
        break;
      case "name-asc":
        sorted.sort((a, b) => a.filename.localeCompare(b.filename));
        break;
      case "size-desc":
        sorted.sort((a, b) => b.size - a.size);
        break;
      default:
        sorted.sort((a, b) => b.uploadedAt.getTime() - a.uploadedAt.getTime());
    }
    return sorted;
  }, [docs, query, sort, category]);

  // An empty "Belongs to" (emptyMessage set) keeps the Filters button below:
  // on a phone the chips live in its sheet, so it is the way back.
  const empty = docs.length === 0;
  if (empty && !emptyMessage) {
    return (
      <div className={emptyStateClass("flex flex-col items-center gap-3")}>
        <p className="text-sm text-muted">No documents uploaded yet.</p>
        <Link href={uploadHref("/documents")} className={buttonClass("primary")}>
          <Upload size={16} />
          Upload a document
        </Link>
      </div>
    );
  }

  // #944 — below `md` these sit in the Filters sheet with the page's "Belongs
  // to" chips, so the first document is on the first screen.
  const selects = (
    <>
      <SelectWrapper>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as "ALL" | DocumentCategory)}
          aria-label="Filter by document type"
          className={selectClass}
        >
          <option value="ALL">All document types</option>
          {DOCUMENT_CATEGORIES.map((key) => (
            <option key={key} value={key}>{DOCUMENT_CATEGORY_LABELS[key]}</option>
          ))}
        </select>
      </SelectWrapper>
      <SelectWrapper>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          aria-label="Sort documents"
          className={selectClass}
        >
          {(Object.keys(SORT_LABELS) as SortKey[]).map((key) => (
            <option key={key} value={key}>
              {SORT_LABELS[key]}
            </option>
          ))}
        </select>
      </SelectWrapper>
    </>
  );

  return (
    <div className="space-y-3">
      {/* One sheet at one place in the tree whether or not the chosen "Belongs
          to" has documents, so choosing a chip in it never closes it. */}
      <div className={cn("flex items-center gap-2 md:justify-between", empty && "md:hidden")}>
        {!empty && (
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            // #252: docs is now one bounded, paginated page rather than the
            // household's entire document history, so this only searches
            // what's currently loaded — the global search bar (⌘K) covers
            // every document regardless of page.
            placeholder="Search this page by filename or record…"
            className={`${inputClass} min-w-0 flex-1 md:max-w-xs`}
          />
        )}
        {(belongsTo || !empty) && (
          <ListFilterSheet active={(belongsToActive ? 1 : 0) + (!empty && category !== "ALL" ? 1 : 0)}>
            {belongsTo}
            {!empty && <div className="flex flex-col gap-2">{selects}</div>}
          </ListFilterSheet>
        )}
        {!empty && <div className="hidden flex-wrap gap-2 md:flex">{selects}</div>}
      </div>

      {empty ? (
        <p className={emptyStateClass()}>
          {emptyMessage}
        </p>
      ) : visible.length === 0 ? (
        <p className={emptyStateClass()}>
          No documents match the selected filters.
        </p>
      ) : (
        <>
          {/* Table — md and up */}
          <Card padding="none" className="hidden overflow-x-auto md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted">
                  <th className="px-4 py-2 font-medium">File</th>
                  <th className="px-4 py-2 font-medium">Document type</th>
                  <th className="px-4 py-2 font-medium">Belongs to</th>
                  <th className="px-4 py-2 font-medium">Uploaded</th>
                  <th className="px-4 py-2 text-right font-medium">Size</th>
                  <th className="px-4 py-2">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((doc) => (
                  <tr key={`${doc.type}-${doc.id}`} className="border-b border-border last:border-0">
                    <td className="max-w-xs px-4 py-2">
                      <DocumentLink
                        href={doc.downloadHref}
                        filename={doc.filename}
                        mimeType={doc.mimeType}
                        size={doc.size}
                        className="flex items-center gap-2 hover:underline"
                      >
                        <FileIcon mimeType={doc.mimeType} />
                        <span className="truncate">{doc.filename}</span>
                      </DocumentLink>
                    </td>
                    <td className="px-4 py-2">
                      <Pill tone="plain">{documentTypeLabel(doc.category)}</Pill>
                    </td>
                    <td className="max-w-xs px-4 py-2">
                      <div className="flex items-center gap-2">
                        <Pill tone="plain" className="shrink-0">{doc.type}</Pill>
                        <Link href={doc.parentHref} className="truncate text-accent hover:underline pointer-coarse:-my-3 pointer-coarse:py-3">
                          {doc.parentTitle}
                        </Link>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-muted">
                      <Timestamp value={doc.uploadedAt} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right text-muted">
                      {humanFileSize(doc.size)}
                    </td>
                    <td className="px-4 py-2 text-right">
                      <div className="flex items-center justify-end">
                        {isPreviewable(doc.mimeType) && (
                          <button
                            type="button"
                            onClick={() => setPreview(doc)}
                            aria-label={`Preview ${doc.filename}`}
                            className={buttonClass("quiet", { icon: true }, "text-muted")}
                          >
                            <Eye size={16} />
                          </button>
                        )}
                        {shareable(doc) && (
                          <DocumentShareButton
                            documentId={doc.id}
                            href={doc.downloadHref}
                            filename={doc.filename}
                            mimeType={doc.mimeType}
                          />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          {/* Cards — below md */}
          <div className="grid grid-cols-1 gap-2 md:hidden">
            {visible.map((doc) => (
              <Card
                key={`${doc.type}-${doc.id}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <DocumentLink
                    href={doc.downloadHref}
                    filename={doc.filename}
                    mimeType={doc.mimeType}
                    size={doc.size}
                    className="flex min-w-0 items-center gap-2 hover:underline"
                  >
                    <FileIcon mimeType={doc.mimeType} />
                    <span className="min-w-0 truncate text-sm font-medium">{doc.filename}</span>
                  </DocumentLink>
                  <div className="flex shrink-0 items-center pointer-coarse:gap-2">
                    {isPreviewable(doc.mimeType) && (
                      <button
                        type="button"
                        onClick={() => setPreview(doc)}
                        aria-label={`Preview ${doc.filename}`}
                        className={buttonClass("quiet", { icon: true }, "shrink-0 text-muted")}
                      >
                        <Eye size={16} />
                      </button>
                    )}
                    {shareable(doc) && (
                      <DocumentShareButton
                        documentId={doc.id}
                        href={doc.downloadHref}
                        filename={doc.filename}
                        mimeType={doc.mimeType}
                      />
                    )}
                  </div>
                </div>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  <dt className="text-muted">Document type</dt>
                  <dd>{documentTypeLabel(doc.category)}</dd>
                  <dt className="text-muted">Belongs to</dt>
                  <dd className="min-w-0 truncate pointer-coarse:-my-3.5 pointer-coarse:py-3.5">
                    {doc.type} ·{" "}
                    <Link href={doc.parentHref} className={`text-accent hover:underline ${tapAreaClass}`}>
                      {doc.parentTitle}
                    </Link>
                  </dd>
                </dl>
                <p className="mt-1 text-xs text-muted">
                  <Timestamp value={doc.uploadedAt} /> · {humanFileSize(doc.size)}
                </p>
              </Card>
            ))}
          </div>
        </>
      )}

      {preview && (
        <DocumentPreviewModal
          doc={{ ...preview, id: shareable(preview) ? preview.id : undefined }}
          onClose={() => {
            setPreview(null);
          }}
        />
      )}
    </div>
  );
}

function FileIcon({ mimeType }: { mimeType: string }) {
  const Icon = mimeType.startsWith("image/") ? ImageIcon : FileText;
  return <Icon size={16} className="shrink-0 text-muted" />;
}
