"use client";

import { useTransition } from "react";
import { Check } from "lucide-react";
import { showToast } from "@/components/Toast";
import { markContractStillNeeded } from "@/lib/actions/contracts";
import { buttonClass } from "@/lib/ui";

// #243 — answers a Contract's Cost review (ADR 0005) with "yes, keep paying
// for it". The next Cost review is then the household's interval on, so the
// row leaves Needs attention. The other answer is Mark cancelled, beside it.
export function StillNeededButton({ contractId, title }: { contractId: string; /** The Contract's name, for the button's accessible name. */ title: string }) {
  const [pending, startTransition] = useTransition();

  function answer() {
    startTransition(async () => {
      try {
        const result = await markContractStillNeeded(contractId);
        if (result?.error) showToast(result.error, "error");
        else showToast(result?.success ?? "Marked as still needed.");
      } catch {
        showToast("Something went wrong. Please try again.", "error");
      }
    });
  }

  return (
    <button
      type="button"
      onClick={answer}
      disabled={pending}
      aria-label={`Still needed: ${title}`}
      className={buttonClass("secondary")}
    >
      <Check size={16} className="hidden sm:block" />
      Still needed
    </button>
  );
}
