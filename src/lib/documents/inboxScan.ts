import { z } from "zod";
import type { InboxTargetType } from "@/generated/prisma/enums";
import { getOllamaConfig, isOllamaConfigured } from "@/lib/appSettings";
import { canReadDirectly, isByokConfigured } from "@/lib/ai/extract";
import type { ByokUser } from "@/lib/ai/types";

// #798 — the saved scans of a document waiting in the Inbox, one per type it
// can be filed as (InboxDocument.scanResults). They hold private details from
// the document: never log them. They go when its row does, on filing or discard.

const savedScan = z.object({
  fields: z.record(z.string(), z.string()),
  source: z.enum(["byok", "heuristic", "llm", "none"]),
  /** The AI was wanted but none was set up, so scan again once one is. */
  aiMissing: z.literal(true).optional(),
});
const savedScans = z.partialRecord(z.enum(["CONTRACT", "PRODUCT", "INVENTORY"]), savedScan);

export type SavedScan = z.infer<typeof savedScan>;

/** The saved scan for this type; null when there's none, or it can't be read. */
export function readSavedScan(scanResults: string | null, target: InboxTargetType): SavedScan | null {
  if (!scanResults) return null;
  try {
    const parsed = savedScans.safeParse(JSON.parse(scanResults));
    return (parsed.success && new Map(Object.entries(parsed.data)).get(target)) || null;
  } catch {
    return null;
  }
}

/**
 * Whether an AI is set up that could be asked about this document. It only
 * decides whether a scan saved without one is worth repeating; the extractors
 * report whether the AI was asked.
 */
export async function canAskAi(byokUser: ByokUser, mimeType: string, text: string): Promise<boolean> {
  if (isByokConfigured(byokUser) && canReadDirectly(mimeType)) {
    if (byokUser.aiProvider !== "OLLAMA") return true;
    // As a provider, Ollama reads images only (providers/ollama.ts).
    if (mimeType.startsWith("image/") && (await getOllamaConfig()).baseUrl) return true;
  }
  return text.trim() !== "" && (await isOllamaConfigured());
}
