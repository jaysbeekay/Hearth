import { Timestamp } from "@/components/Timestamp";

export function RecordMeta({
  createdByName,
  creatorRemoved,
  createdAt,
  updatedAt,
  updatedByName,
  memberCount,
}: {
  createdByName: string;
  /** #836 — whoever added it has been removed; createdByName is only who holds it now. */
  creatorRemoved: boolean;
  createdAt: Date;
  updatedAt: Date;
  /** #286 — who last edited the record. Null/undefined (e.g. a row edited
   * before this field existed, or by a since-removed member) falls back to
   * the old "Last updated {date}" wording rather than naming no one. */
  updatedByName?: string | null;
  /** #285 — household size, so visibility reads as a stated fact ("all 4
   * members") rather than a vague reassurance. Omitted (rather than showing
   * a wrong number) if the caller couldn't look it up. */
  memberCount?: number;
}) {
  const wasUpdated = updatedAt.getTime() !== createdAt.getTime();

  return (
    <p className="text-xs text-muted">
      Added by {creatorRemoved ? "a former member" : createdByName} on <Timestamp value={createdAt} />
      {wasUpdated && (
        <>
          {updatedByName ? ` · Last changed by ${updatedByName} on ` : " · Last updated "}
          <Timestamp value={updatedAt} />
        </>
      )}
      {memberCount != null &&
        ` · Visible to ${memberCount === 1 ? "your whole household" : `all ${memberCount} household members`}`}
    </p>
  );
}
