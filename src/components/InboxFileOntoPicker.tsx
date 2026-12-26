"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { fileInboxDocumentOntoRecord, listInboxFileTargets } from "@/lib/actions/import";
import { showToast } from "@/components/Toast";
import { INBOX_FILE_TARGET_LABELS } from "@/lib/documents/inboxFileKinds";
import type { InboxFileTargetGroup } from "@/lib/documents/inboxFileTargets";
import type { SearchTextKind } from "@/lib/documents/documentText";
import { buttonClass, inputClass } from "@/lib/ui";

type Loaded = { kind: SearchTextKind; groups?: InboxFileTargetGroup[]; error?: string };

// #581 — files an Inbox Document onto a record that already exists: pick the
// record's parent (the Vehicle, Property, Trip or Holding), then the record.
// Nothing is created here.
export function InboxFileOntoPicker({
  inboxId,
  filename,
  kind,
  onFiled,
}: {
  inboxId: string;
  filename: string;
  kind: SearchTextKind;
  onFiled: () => void;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [parent, setParent] = useState("");
  const [recordId, setRecordId] = useState("");
  const [filing, setFiling] = useState(false);
  const [error, setError] = useState<string>();
  const labels = INBOX_FILE_TARGET_LABELS[kind];

  useEffect(() => {
    let current = true;
    listInboxFileTargets(kind)
      .catch(() => ({ error: "Couldn't load the records. Try again." }))
      .then((result) => {
        if (!current) return;
        setLoaded({ kind, ...result });
        setParent("");
        setRecordId("");
        setError(undefined);
      });
    return () => {
      current = false;
    };
  }, [kind]);

  // The last kind's records aren't this kind's: loading again until they arrive.
  if (!loaded || loaded.kind !== kind) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted">
        <Loader2 size={16} className="animate-spin" /> Loading…
      </p>
    );
  }
  if (loaded.error) return <p className="text-xs text-danger">{loaded.error}</p>;

  const groups = loaded.groups ?? [];
  if (groups.length === 0) {
    return (
      <p className="text-sm text-muted">
        There&apos;s no {labels.record.toLowerCase()} to add this to yet. Add one on its {labels.parent.toLowerCase()}
        &apos;s page first, then come back.
      </p>
    );
  }

  // One parent needs no choosing.
  const group = groups.length === 1 ? groups[0] : groups[Number(parent)];

  async function file() {
    setFiling(true);
    setError(undefined);
    const result = await fileInboxDocumentOntoRecord(inboxId, kind, recordId).catch(() => ({
      error: "Couldn't file it. Try again.",
    }));
    setFiling(false);
    if (result.error) {
      setError(result.error);
      showToast(`${filename}: ${result.error}`, "error");
      return;
    }
    showToast(`Filed ${filename}`);
    onFiled();
  }

  const fieldLabel = "flex items-center gap-1 text-xs font-medium text-muted";
  return (
    <div>
      <div className="grid gap-2 sm:grid-cols-2">
        {groups.length > 1 && (
          <div className="space-y-0.5">
            <label htmlFor={`${inboxId}-onto-parent`} className={fieldLabel}>
              {labels.parent}
            </label>
            <select
              id={`${inboxId}-onto-parent`}
              value={parent}
              disabled={filing}
              onChange={(e) => {
                setParent(e.target.value);
                setRecordId("");
              }}
              className={inputClass}
            >
              <option value="">Choose…</option>
              {groups.map((g, index) => (
                <option key={index} value={index}>
                  {g.label}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="space-y-0.5">
          <label htmlFor={`${inboxId}-onto-record`} className={fieldLabel}>
            {labels.record}
            {groups.length === 1 && ` · ${groups[0].label}`}
          </label>
          <select
            id={`${inboxId}-onto-record`}
            value={recordId}
            disabled={filing || !group}
            onChange={(e) => setRecordId(e.target.value)}
            className={inputClass}
          >
            <option value="">Choose…</option>
            {group?.records.map((record) => (
              <option key={record.id} value={record.id}>
                {record.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      <button
        type="button"
        onClick={() => void file()}
        disabled={filing || !recordId}
        className={buttonClass("primary", {}, "mt-3")}
      >
        {filing ? "Filing…" : `Add to ${labels.record.toLowerCase()}`}
      </button>
    </div>
  );
}
