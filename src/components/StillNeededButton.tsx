"use client";

import { useRef, useTransition } from "react";
import { Check } from "lucide-react";
import { showToast } from "@/components/Toast";
import { markContractStillNeeded, undoContractStillNeeded } from "@/lib/actions/contracts";
import type { CostReviewBefore } from "@/lib/commands/contracts";
import { captureFocusOrigin, returnFocus } from "@/lib/focusReturn";
import { buttonClass } from "@/lib/ui";

// #243 — answers a Contract's Cost review (ADR 0005) with "yes, keep paying
// for it". The next Cost review is then the household's interval on, so the
// row leaves Needs attention. The other answer is Mark cancelled, beside it.
export function StillNeededButton({
  contractId,
  title,
}: {
  contractId: string;
  /** The Contract's name, for the button's accessible name. */
  title: string;
}) {
  const [pending, startTransition] = useTransition();
  const buttonRef = useRef<HTMLButtonElement>(null);

  // A slip would put the question off by a whole interval, so the toast
  // offers Undo, and offers it again if the Undo itself couldn't be sent.
  function offerUndo(message: string, before: CostReviewBefore, variant: "success" | "error" = "success") {
    showToast(message, variant, {
      action: {
        label: "Undo",
        onClick: async () => {
          try {
            const undone = await undoContractStillNeeded(contractId, before);
            if (undone?.error) showToast(undone.error, "error");
            else showToast(undone?.success ?? "Cost review is due again.");
          } catch {
            offerUndo("Couldn't undo that. Check your connection and try again.", before, "error");
          }
        },
      },
    });
  }

  function answer() {
    // Captured now: answering takes this button's row off the page.
    const origin = captureFocusOrigin(buttonRef.current);
    startTransition(async () => {
      try {
        const result = await markContractStillNeeded(contractId);
        if (result?.error) {
          showToast(result.error, "error");
          return;
        }
        const before = result?.undo;
        const success = result?.success ?? "Marked as still needed.";
        if (before) offerUndo(success, before);
        else showToast(success);
        returnFocus(origin, { removed: true });
      } catch {
        showToast("Something went wrong. Please try again.", "error");
      }
    });
  }

  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={answer}
      disabled={pending}
      aria-label={`Still needed: ${title}`}
      className={buttonClass("secondary")}
    >
      <Check size={16} aria-hidden />
      Still needed
    </button>
  );
}
