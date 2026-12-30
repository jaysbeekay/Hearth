"use client";

import { useTransition } from "react";
import { showToast } from "@/components/Toast";
import { Banner } from "@/components/ui/Banner";
import { buttonClass } from "@/lib/ui";
import type { ActionState } from "@/lib/actions/auth";

// #458 — shown on a Contract still in the retired Warranty Category. Moving
// it needs no confirmation: the Contract goes to Recently deleted, not away.
export function WarrantyContractNotice({
  move,
  keep,
}: {
  /** Left out until Items are switched on (#380). */
  move?: () => Promise<ActionState>;
  keep: () => Promise<ActionState>;
}) {
  const [pending, startTransition] = useTransition();
  const run = (action: () => Promise<ActionState>) =>
    startTransition(async () => {
      const result = await action();
      if (result?.error) showToast(result.error, "error");
      else if (result?.success) showToast(result.success, "success");
    });

  return (
    <Banner role="status" data-testid="warranty-contract-notice" className="flex flex-wrap items-center justify-between gap-3">
      <p>
        {move
          ? "This looks like a warranty. Warranties are kept on items now: move it, with its documents, or keep it as a contract."
          : "This looks like a warranty. Contracts no longer have a warranty category: you can keep it as a contract under Other."}
      </p>
      <div className="flex flex-wrap gap-2">
        {move && (
          <button type="button" disabled={pending} onClick={() => run(move)} className={buttonClass("primary")}>
            Move to items
          </button>
        )}
        <button type="button" disabled={pending} onClick={() => run(keep)} className={buttonClass("secondary")}>
          Keep as a contract
        </button>
      </div>
    </Banner>
  );
}
