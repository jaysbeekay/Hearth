import type { DisplayMessage, ExpiredProposal } from "@/components/ChatMessageList";
import { STOPPED_REPLY_NOTE } from "@/lib/chat/streamEvents";

/** The stored columns a re-opened conversation is rebuilt from. */
export interface TranscriptRow {
  id: string;
  role: "USER" | "ASSISTANT" | "TOOL";
  content: string;
  toolName: string | null;
}

const NOUNS: Record<string, string> = { contract: "contract", product: "warranty" };

/** What a stored tool result proposed, in a few words, or null if it isn't a proposal. */
function proposalSummary(content: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || (parsed as { proposed?: unknown }).proposed !== true) return null;
  const p = parsed as { entity?: string; operation?: string; label?: string; data?: Record<string, unknown> };
  const noun = NOUNS[p.entity ?? ""] ?? "record";
  const name = p.operation === "update" ? p.label : (p.data?.title ?? p.data?.description);
  const verb = p.operation === "update" ? "Update" : "Add";
  return typeof name === "string" && name ? `${verb} ${noun} "${name}"` : `${verb} ${noun}`;
}

/**
 * #610 — the messages a re-opened conversation shows. A proposal card lived
 * only in the page that received it, and whether it was confirmed or
 * cancelled isn't stored, so each past proposal comes back as a read-only
 * note under the reply that followed it, never as a card that could still
 * write. A proposal followed by no reply, or by a stopped one, is left out:
 * a stopped turn never showed its card. Assistant rows that only requested
 * tools (no text) are internal plumbing and aren't shown.
 */
export function toTranscript(rows: TranscriptRow[]): DisplayMessage[] {
  const shown: DisplayMessage[] = [];
  let pending: ExpiredProposal[] = [];
  for (const row of rows) {
    if (row.role === "TOOL") {
      const summary = proposalSummary(row.content);
      if (summary) pending.push({ id: row.id, summary });
      continue;
    }
    if (row.role === "ASSISTANT" && !row.content.trim()) continue;
    const message: DisplayMessage = { id: row.id, role: row.role, content: row.content };
    const stopped = row.content.endsWith(STOPPED_REPLY_NOTE);
    if (row.role === "ASSISTANT" && !stopped && pending.length > 0) message.expiredProposals = pending;
    // Attached to this reply, or (a new question) left behind by a stopped turn.
    pending = [];
    shown.push(message);
  }
  return shown;
}
