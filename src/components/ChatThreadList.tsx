"use client";

import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { ConfirmForm } from "@/components/ConfirmForm";
import { deleteChatThread } from "@/lib/actions/chatThreads";
import { cn } from "@/lib/utils";
import { buttonClass } from "@/lib/ui";

export interface ThreadSummary {
  id: string;
  title: string | null;
  updatedAt: Date;
}

export function ChatThreadList({
  threads,
  activeThreadId,
  onNavigate,
}: {
  threads: ThreadSummary[];
  activeThreadId: string | null;
  /** Called when a "New chat" or thread link is clicked — used to close the mobile sheet this list is shown in. */
  onNavigate?: () => void;
}) {
  return (
    <div className="flex h-full flex-col">
      <div className="p-3">
        <Link
          href="/assistant"
          onClick={onNavigate}
          className={buttonClass("secondary")}
        >
          <Plus size={16} />
          New chat
        </Link>
        {/* #285 — the one deliberate exception to "everything is
            household-wide", so it needs to be stated, not just true. */}
        <p className="mt-2 text-center text-xs text-muted">Private to you — other household members can&apos;t see these.</p>
      </div>
      <nav aria-label="Conversations" className="flex-1 space-y-1 overflow-y-auto px-3 pb-3">
        {threads.length === 0 && (
          <p className="px-2 text-xs text-muted">No conversations yet.</p>
        )}
        {threads.map((thread) => (
          <div
            key={thread.id}
            className={cn(
              "group flex items-center gap-1 rounded-lg px-2 py-2 text-sm",
              thread.id === activeThreadId
                ? "bg-accent/10 text-accent"
                : "hover:bg-hover",
            )}
          >
            <Link
              href={`/assistant?thread=${thread.id}`}
              onClick={onNavigate}
              className="flex-1 truncate pointer-coarse:-my-3 pointer-coarse:py-3"
            >
              {thread.title || "New conversation"}
            </Link>
            <ConfirmForm
              action={() => deleteChatThread(thread.id)}
              confirmText="Delete this conversation? This can't be undone."
              actionLabel="Delete conversation"
              ariaLabel="Delete conversation"
              successMessage=""
              className={buttonClass("quiet", { icon: true }, "shrink-0 text-muted opacity-0 hover:text-danger group-hover:opacity-100")}
            >
              <Trash2 size={16} />
            </ConfirmForm>
          </div>
        ))}
      </nav>
    </div>
  );
}
