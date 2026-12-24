import { Trash2 } from "lucide-react";
import { deleteDocumentAction, restoreDocumentAction } from "@/lib/actions/documents";
import { ConfirmForm } from "@/components/ConfirmForm";
import { WriteOnly } from "@/components/CanWriteProvider";
import type { OwnedDocumentKind } from "@/lib/documents/kinds";
import { menuItemClass } from "@/lib/ui";

// #396 — the same delete for a Document of every kind: to Trash, with Undo,
// and queued as a `document` sync op when offline. An item of the row's ⋮ menu (#795).
export function DocumentDeleteButton({
  kind,
  documentId,
  ownerId,
  filename,
}: {
  kind: OwnedDocumentKind;
  documentId: string;
  ownerId: string;
  filename: string;
}) {
  // #400 — read-only members don't get a delete they can't use.
  return (
    <WriteOnly>
      <ConfirmForm
        removesRow
        action={deleteDocumentAction.bind(null, kind, documentId, ownerId)}
        undo={{ action: restoreDocumentAction.bind(null, kind, documentId) }}
        confirmText={`Delete ${filename}? You can restore it within 30 days from Household settings → Recently deleted.`}
        className={menuItemClass({ destructive: true })}
        offline={{
          entity: "document",
          kind,
          entityId: documentId,
          parentId: ownerId,
          label: `Delete ${filename}`,
        }}
      >
        <Trash2 size={16} aria-hidden />
        Delete
      </ConfirmForm>
    </WriteOnly>
  );
}
