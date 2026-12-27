import { Timestamp } from "@/components/Timestamp";
import { FileText, History } from "lucide-react";
import { setDocumentImportantAction } from "@/lib/actions/documents";
import { DocumentLink } from "@/components/DocumentLink";
import { DocumentPreviewButton } from "@/components/DocumentPreviewButton";
import { DocumentRowMenu } from "@/components/DocumentRowMenu";
import { DocumentThumbnail } from "@/components/DocumentThumbnail";
import { DocumentTypeSelect } from "@/components/DocumentTypeSelect";
import { ImportantToggle } from "@/components/ImportantToggle";
import { listedDocumentHref, type ListedDocumentKind } from "@/lib/documents/kinds";
import { setItemDocumentImportantAction } from "@/lib/actions/items";
import {
  documentTypeLabel,
  groupDocumentVersions,
  olderVersionShowsStar,
  showsThumbnail,
  type DocumentListRow,
  type DocumentVersionLink,
} from "@/lib/documents/documentList";
import { humanFileSize } from "@/lib/utils";
import { Pill } from "@/components/ui/Pill";

// #397 — the one Document list, for every kind of record. Each Document
// shows its type, a star, a preview where the browser can show the file, and
// a ⋮ menu with Share and a delete to Trash with Undo (#795); re-uploads are grouped under the latest
// version (#206). A server component, so the page (and its offline copy)
// renders the list without a client fetch.

type Row = DocumentListRow & {
  /** A Warranty Document's legacy kind (PRODUCT rows), or an Item Document's kind (ITEM rows). */
  kind?: string;
};

function TypePill({ label }: { label: string | null }) {
  if (!label) return null;
  return <Pill tone="plain">{label}</Pill>;
}

export function DocumentList({
  kind,
  ownerId,
  ownerName,
  documents,
  trashedLinks,
}: {
  kind: ListedDocumentKind;
  /** The record every Document in the list belongs to. */
  ownerId: string;
  /** The record's name, for the preview image's alt text (#617). */
  ownerName: string;
  documents: Row[];
  /**
   * Version links of this record's Documents in Trash (getTrashedVersionLinks),
   * so a version in Trash doesn't split its Document in two.
   */
  trashedLinks?: DocumentVersionLink[];
}) {
  // #646 — the wrapper is the focus list, so it's still there to hand focus
  // on from once the last Document is deleted.
  if (documents.length === 0) {
    return (
      <div data-focus-list>
        <p className="text-sm text-muted">No documents uploaded yet.</p>
      </div>
    );
  }

  // A Warranty's and an Item's Documents carry a kind (invoice, photo, …)
  // set at upload, which stands in for a type they weren't given.
  const typedAtUpload = kind === "PRODUCT" || kind === "ITEM";
  const productKind = (doc: Row) => (typedAtUpload ? doc.kind : undefined);
  const fileHref = (id: string) => listedDocumentHref(kind, id);
  // An Item's Document has no share link yet, so its preview offers none.
  const shareId = (id: string) => (kind === "ITEM" ? undefined : id);
  const star = (doc: Row) => (
    <ImportantToggle
      isImportant={doc.isImportant}
      action={
        kind === "ITEM" ? setItemDocumentImportantAction.bind(null, doc.id, ownerId) : setDocumentImportantAction.bind(null, kind, doc.id)
      }
      label={doc.filename}
    />
  );

  return (
    <div data-focus-list className="@container">
      <ul className="divide-y divide-border">
        {groupDocumentVersions(documents, trashedLinks).map(({ latest: doc, older }) => {
          const href = fileHref(doc.id);
          return (
            <li key={doc.id} data-focus-row className="py-2">
              {/* #688 — when the list is narrower than 36rem (a phone, or a
                  tablet once the sidebar shows) the actions take a line of
                  their own under the filename: beside it they squeezed the
                  filename to nothing and pushed the page wider than the
                  screen. It follows the list's width, not the screen's. */}
              <div className="flex flex-col gap-1 @xl:flex-row @xl:items-center @xl:justify-between @xl:gap-3">
                {/* #403 — in a narrow list the filename and its metadata stack instead
                    of sharing one line, which squeezed the filename at 390px. */}
                <DocumentLink
                  href={href}
                  filename={doc.filename}
                  mimeType={doc.mimeType}
                  size={doc.size}
                  className="flex min-w-0 flex-col gap-0.5 text-sm hover:text-accent @xl:flex-row @xl:items-center @xl:gap-2"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {showsThumbnail(doc, productKind(doc)) ? (
                      <DocumentThumbnail href={href} />
                    ) : (
                      <FileText size={16} className="shrink-0 text-muted" />
                    )}
                    <span className="min-w-0 truncate">{doc.filename}</span>
                  </span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1 @xl:shrink-0">
                    <span className="text-muted">
                      {humanFileSize(doc.size)} · <Timestamp value={doc.uploadedAt} />
                    </span>
                    {typedAtUpload && <TypePill label={documentTypeLabel(doc, productKind(doc))} />}
                    {older.length > 0 && (
                      <Pill tone="plain">
                        Latest
                      </Pill>
                    )}
                  </span>
                </DocumentLink>
                <div className="flex flex-wrap items-center pointer-coarse:gap-2 @xl:shrink-0">
                  {/* #405 — the type is set here, outside the file link, so an
                      "Add document" upload can be typed afterwards. A Warranty's
                      or an Item's Document's type is fixed at upload (it drives the hero photo). */}
                  {kind !== "PRODUCT" && kind !== "ITEM" && (
                    <DocumentTypeSelect
                      kind={kind}
                      documentId={doc.id}
                      ownerId={ownerId}
                      filename={doc.filename}
                      category={doc.category}
                    />
                  )}
                  <DocumentPreviewButton
                    documentId={shareId(doc.id)}
                    href={href}
                    filename={doc.filename}
                    mimeType={doc.mimeType}
                    typeLabel={documentTypeLabel(doc, productKind(doc))}
                    ownerName={ownerName}
                  />
                  {star(doc)}
                  <DocumentRowMenu
                    kind={kind}
                    ownerId={ownerId}
                    documentId={doc.id}
                    href={href}
                    filename={doc.filename}
                    mimeType={doc.mimeType}
                  />
                </div>
              </div>

              {older.length > 0 && (
                <ul aria-label={`Older versions of ${doc.filename}`} data-focus-list className="ml-6 mt-1 border-l border-border pl-4">
                  {older.map((v) => (
                    <li key={v.id} data-focus-row className="flex flex-col gap-1 @xl:flex-row @xl:items-center @xl:justify-between @xl:gap-3">
                      <DocumentLink
                        href={fileHref(v.id)}
                        filename={v.filename}
                        mimeType={v.mimeType}
                        size={v.size}
                        className="flex min-w-0 flex-col gap-0.5 text-xs text-muted hover:text-accent @xl:flex-row @xl:items-center @xl:gap-2"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <History size={16} className="shrink-0" />
                          <span className="min-w-0 truncate">{v.filename}</span>
                        </span>
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 @xl:shrink-0">
                          <span>
                            {humanFileSize(v.size)} · <Timestamp value={v.uploadedAt} />
                          </span>
                          <TypePill label={documentTypeLabel(v, productKind(v))} />
                        </span>
                      </DocumentLink>
                      <div className="flex flex-wrap items-center pointer-coarse:gap-2 @xl:shrink-0">
                        <DocumentPreviewButton
                          documentId={shareId(v.id)}
                          href={fileHref(v.id)}
                          filename={v.filename}
                          mimeType={v.mimeType}
                          typeLabel={documentTypeLabel(v, productKind(v))}
                          ownerName={ownerName}
                        />
                        {olderVersionShowsStar(v) && star(v)}
                        <DocumentRowMenu
                          kind={kind}
                          ownerId={ownerId}
                          documentId={v.id}
                          href={fileHref(v.id)}
                          filename={v.filename}
                          mimeType={v.mimeType}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
