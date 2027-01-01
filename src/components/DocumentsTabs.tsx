import Link from "next/link";
import { Upload } from "lucide-react";
import { TakePhotoButton } from "@/components/TakePhotoButton";
import { DOCUMENTS_TABS } from "@/lib/routeLabels";
import { buttonClass } from "@/lib/ui";
import { uploadHref } from "@/lib/uploadOrigin";

// Shared tab strip connecting /documents and /documents/inbox, so the two
// routes read as one workflow (upload → inbox → filed) instead of a page
// with a disconnected "Needs review" pill bolted on (#171).
function tabClass(active: boolean) {
  return `border-b-2 px-1 pb-2 text-sm font-medium pointer-coarse:-mt-3.5 pointer-coarse:pt-3.5 ${
    active ? "border-accent text-accent" : "border-transparent text-muted hover:text-foreground"
  }`;
}

export function DocumentsTabs({
  active,
  inboxCount,
  filedCount,
  allCount,
  importsCount = 0,
}: {
  active: "inbox" | "filed" | "all" | "imports";
  inboxCount: number;
  filedCount: number;
  allCount: number;
  /** Pending MCP import proposals (#529); the tab shows only when there are some. */
  importsCount?: number;
}) {
  return (
    <div className="flex gap-6 border-b border-border text-scaled:flex-wrap text-scaled:gap-y-0">
      <Link href={DOCUMENTS_TABS.inbox.href} className={tabClass(active === "inbox")}>
        {DOCUMENTS_TABS.inbox.label} {inboxCount > 0 && `(${inboxCount})`}
      </Link>
      <Link href={DOCUMENTS_TABS.filed.href} className={tabClass(active === "filed")}>
        {DOCUMENTS_TABS.filed.label} ({filedCount})
      </Link>
      <Link href={DOCUMENTS_TABS.all.href} className={tabClass(active === "all")}>
        {DOCUMENTS_TABS.all.label} ({allCount})
      </Link>
      {(importsCount > 0 || active === "imports") && (
        <Link href={DOCUMENTS_TABS.imports.href} className={tabClass(active === "imports")}>
          {DOCUMENTS_TABS.imports.label} ({importsCount})
        </Link>
      )}
    </div>
  );
}

// Header actions shared by every Documents tab (#401): Upload opens the
// /import queue, and on phones Take photo saves a camera shot to the Inbox.
// In the page flow rather than floating, so they never cover a row.
export function DocumentsUploadActions({ from }: { from: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <TakePhotoButton />
      <Link href={uploadHref(from)} className={`${buttonClass("secondary")} gap-2`}>
        <Upload size={16} />
        Upload
      </Link>
    </div>
  );
}
