"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { fileInboxDocumentOntoRecord, listInboxFileTargets } from "@/lib/actions/import";
import { showToast } from "@/components/Toast";
import { chosenInboxFileGroup, inboxFileTargetLabels } from "@/lib/documents/inboxFileKinds";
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
  onFiling,
  onFiled,
}: {
  inboxId: string;
  filename: string;
  kind: SearchTextKind;
  /** Filing started or stopped, so the row can hold its type list still meanwhile. */
  onFiling: (filing: boolean) => void;
  onFiled: () => void;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [parent, setParent] = useState("");
  const [recordId, setRecordId] = useState("");
  const [filing, setFiling] = useState(false);
  const [error, setError] = useState<string>();
  // Counts the loads asked for: Try again, and after a filing was refused.
  const [loads, setLoads] = useState(0);
  const labels = inboxFileTargetLabels(kind);

  useEffect(() => {
    let current = true;
    listInboxFileTargets(kind)
      .catch(() => ({ error: "Couldn't load the records." }))
      .then((result) => {
        if (!current) return;
        setLoaded({ kind, ...result });
        setParent("");
        setRecordId("");
      });
    return () => {
      current = false;
    };
  }, [kind, loads]);

  // The last kind's records aren't this kind's: loading again until they arrive.
  if (!loaded || loaded.kind !== kind) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted">
        <Loader2 size={16} className="animate-spin" /> Loading…
      </p>
    );
  }
  if (loaded.error) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-xs text-danger">
          {loaded.error}
        </p>
        <button
          type="button"
          onClick={() => {
            setLoaded(null);
            setLoads((n) => n + 1);
          }}
          className={buttonClass("secondary")}
        >
          Try again
        </button>
      </div>
    );
  }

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
  const group = chosenInboxFileGroup(groups, parent);

  async function file() {
    setFiling(true);
    onFiling(true);
    setError(undefined);
    const result = await fileInboxDocumentOntoRecord(inboxId, kind, recordId).catch(() => ({
      error: "Couldn't file it. Try again.",
    }));
    if (result.error) {
      setFiling(false);
      onFiling(false);
      setError(result.error);
      showToast(`${filename}: ${result.error}`, "error");
      // The record may have gone to Trash meanwhile: offer what's there now.
      setLoads((n) => n + 1);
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
            onChange={(e) => {
              setRecordId(e.target.value);
            }}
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
      {error && (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      )}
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
