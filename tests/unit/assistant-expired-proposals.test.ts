// #610 — a proposal card exists only in the page that received it. Re-opening
// the conversation rebuilds it from the stored thread, where the proposal is
// kept (as its tool result) but not whether it was confirmed or cancelled.
// So each past proposal comes back as a read-only "expired" note under the
// reply it belonged to, never as a card that could still write.
import { describe, expect, it } from "vitest";
import { toTranscript, type TranscriptRow } from "@/lib/chat/transcript";
import { markReplyStopped } from "@/lib/chat/streamEvents";

let n = 0;
function row(partial: Pick<TranscriptRow, "role" | "content"> & Partial<TranscriptRow>): TranscriptRow {
  n += 1;
  return { id: `m${n}`, toolName: null, ...partial };
}

const proposal = (extra: Record<string, unknown>) => JSON.stringify({ proposed: true, data: {}, ...extra });

describe("toTranscript (#610)", () => {
  it("shows a past proposal as expired under the reply that offered it", () => {
    const rows = [
      row({ role: "USER", content: "Add my broadband" }),
      row({ role: "ASSISTANT", content: "" }),
      row({
        role: "TOOL",
        toolName: "propose_create_contract",
        content: proposal({ entity: "contract", operation: "create", data: { title: "Broadband" } }),
      }),
      row({ role: "ASSISTANT", content: "Confirm the card below to save it." }),
    ];
    const transcript = toTranscript(rows);
    expect(transcript.map((m) => [m.role, m.content])).toEqual([
      ["USER", "Add my broadband"],
      ["ASSISTANT", "Confirm the card below to save it."],
    ]);
    expect(transcript[1].expiredProposals).toEqual([{ id: rows[2].id, summary: 'Add contract "Broadband"' }]);
    expect(transcript[1].proposedActions).toBeUndefined();
  });

  it("names an update by its record, and a Product as a warranty", () => {
    const transcript = toTranscript([
      row({
        role: "TOOL",
        toolName: "propose_update_product",
        content: proposal({ entity: "product", operation: "update", label: "TV", data: { vendor: "JB" } }),
      }),
      row({
        role: "TOOL",
        toolName: "propose_create_product",
        content: proposal({ entity: "product", operation: "create", data: { description: "Fridge" } }),
      }),
      row({ role: "ASSISTANT", content: "Two cards." }),
    ]);
    expect(transcript[0].expiredProposals?.map((p) => p.summary)).toEqual(['Update warranty "TV"', 'Add warranty "Fridge"']);
  });

  it("leaves out other tool results, and a proposal the model refused", () => {
    const transcript = toTranscript([
      row({ role: "TOOL", toolName: "list_contracts", content: "[]" }),
      row({ role: "TOOL", toolName: "propose_create_contract", content: JSON.stringify({ error: "Invalid end date" }) }),
      row({ role: "TOOL", toolName: "get_contract", content: "not json" }),
      row({ role: "ASSISTANT", content: "Nothing to confirm." }),
    ]);
    expect(transcript).toEqual([{ id: expect.any(String), role: "ASSISTANT", content: "Nothing to confirm." }]);
  });

  it("drops a proposal whose reply was stopped, as its card was never shown", () => {
    const transcript = toTranscript([
      row({ role: "USER", content: "Add it" }),
      row({
        role: "TOOL",
        toolName: "propose_create_contract",
        content: proposal({ entity: "contract", operation: "create", data: { title: "Gym" } }),
      }),
      row({ role: "ASSISTANT", content: markReplyStopped("I can add") }),
      row({ role: "USER", content: "Never mind" }),
      row({ role: "ASSISTANT", content: "OK." }),
    ]);
    expect(transcript.every((m) => m.expiredProposals === undefined)).toBe(true);
  });

  it("drops a proposal with no reply after it, as a stopped turn shows none", () => {
    const transcript = toTranscript([
      row({ role: "USER", content: "Add it" }),
      row({
        role: "TOOL",
        toolName: "propose_create_contract",
        content: proposal({ entity: "contract", operation: "create", data: { title: "Gym" } }),
      }),
    ]);
    expect(transcript.map((m) => m.content)).toEqual(["Add it"]);
  });
});
