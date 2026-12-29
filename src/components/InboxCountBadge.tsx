import { cn } from "@/lib/utils";

// How many Documents are waiting in the Inbox, shown beside Documents in the
// sidebar and on the bottom bar (#369, #407). Nothing renders when the
// Inbox is empty. The number itself is hidden from screen readers; the link
// ends with InboxCountText instead, so it reads "Documents 3 in Inbox".
export function InboxCountBadge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) {
    return null;
  }
  return (
    <span
      aria-hidden="true"
      className={cn(
        "rounded-full bg-accent px-1.5 text-xs font-medium leading-[1rem] tabular-nums text-accent-foreground",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/** The count for screen readers. Text rather than an aria-label, so the name keeps the link's visible label (#837), with a space so the two never run together. */
export function InboxCountText({ count }: { count: number }) {
  return count > 0 ? <>{" "}<span className="sr-only">{count} in Inbox</span></> : null;
}
