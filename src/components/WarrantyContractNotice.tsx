"use client";

import { useTransition } from "react";
import { showToast } from "@/components/Toast";
import { Banner } from "@/components/ui/Banner";
import { buttonClass } from "@/lib/ui";
import type { ActionState } from "@/lib/actions/auth";

function noticeText(stays: "cancelled" | "recurring" | null | undefined): string {
  if (stays === "cancelled") return "This looks like a warranty. A cancelled contract stays a contract: keep it under Other.";
  if (stays === "recurring") return "This looks like a warranty. Cover that is billed regularly stays a contract: keep it under Other.";
  return "This looks like a warranty. Warranties are kept on items now. Move it and it becomes an item with its documents, and this contract goes to Recently deleted. Or keep it as a contract under Other.";
}

// #458 — shown on a Contract still in the retired Warranty Category. Moving
// it needs no confirmation: the Contract goes to Recently deleted, not away.
export function WarrantyContractNotice({
  move,
  stays,
  keep,
}: {
  /** Left out for a Contract that can only be kept. */
  move?: () => Promise<ActionState>;
  /** Why it can only be kept. */
  stays?: "cancelled" | "recurring" | null;
  keep: () => Promise<ActionState>;
}) {
  const [pending, startTransition] = useTransition();
  const run = (action: () => Promise<ActionState>) => {
    startTransition(async () => {
      const result = await action();
      if (result?.error) showToast(result.error, "error");
      else if (result?.success) showToast(result.success, "success");
    });
  };

  return (
    <Banner role="status" data-testid="warranty-contract-notice" className="flex flex-wrap items-center justify-between gap-3">
      <p>
        {noticeText(move ? null : stays)}
      </p>
      <div className="flex flex-wrap gap-2">
        {move && (
          <button type="button" disabled={pending} onClick={() => { run(move); }} className={buttonClass("primary")}>
            Move to items
          </button>
        )}
        <button type="button" disabled={pending} onClick={() => { run(keep); }} className={buttonClass("secondary")}>
          Keep as a contract
        </button>
      </div>
    </Banner>
  );
}
