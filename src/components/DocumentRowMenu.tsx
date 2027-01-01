"use client";

import { Share2 } from "lucide-react";
import { DetailOverflowMenu, useCloseOverflowMenu } from "@/components/DetailOverflowMenu";
import { useCanWrite } from "@/components/CanWriteProvider";
import { DocumentDeleteButton } from "@/components/DocumentDeleteButton";
import { DocumentShareButton, useDocumentShare, type SharedDocument } from "@/components/DocumentShareButton";
import type { ListedDocumentKind } from "@/lib/documents/kinds";
import { menuItemClass } from "@/lib/ui";

function ShareItem({ share, pending }: { share: () => Promise<boolean>; pending: boolean }) {
  const closeMenu = useCloseOverflowMenu();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        void share().then((finished) => {
          if (finished) closeMenu();
        });
      }}
      className={menuItemClass()}
    >
      <Share2 size={16} aria-hidden />
      {pending ? "Preparing…" : "Share"}
    </button>
  );
}

type Props = SharedDocument & { kind: ListedDocumentKind; ownerId: string };

/** #795 — Share and Delete for one Document in a list, behind its ⋮ button. */
export function DocumentRowMenu({ kind, ownerId, ...document }: Props) {
  const canWrite = useCanWrite();
  // Read-only members can't delete, and a menu with only Share in it is one
  // tap too many.
  return canWrite ? (
    <ShareAndDeleteMenu kind={kind} ownerId={ownerId} {...document} />
  ) : (
    <DocumentShareButton {...document} />
  );
}

function ShareAndDeleteMenu({ kind, ownerId, ...document }: Props) {
  // Held here, not in the menu: the share link dialog outlives the menu.
  const { share, pending, dialog } = useDocumentShare(document);
  return (
    <>
      <DetailOverflowMenu label={`More actions for ${document.filename}`}>
        <ShareItem share={share} pending={pending} />
        <DocumentDeleteButton
          kind={kind}
          documentId={document.documentId}
          ownerId={ownerId}
          filename={document.filename}
        />
      </DetailOverflowMenu>
      {dialog}
    </>
  );
}
