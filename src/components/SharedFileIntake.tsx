"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { showToast } from "@/components/Toast";
import { saveToInbox } from "@/lib/actions/import";
import { takeSharedFiles, watchSharedFiles } from "@/lib/nativeShare";

/**
 * #1112 — in the phone app, uploads a file sent to Hearth from another app
 * ("Open in Hearth", Share) to the Inbox, says so, and opens the Inbox. One
 * that couldn't be uploaded stays on the phone, with the choice to discard it.
 */
export function SharedFileIntake({ canWrite }: { canWrite: boolean }) {
  const router = useRouter();

  useEffect(
    () =>
      watchSharedFiles(() => {
        void takeSharedFiles(saveToInbox, canWrite, (outcome) => {
          if (outcome.kind === "none") return;
          if (outcome.kind === "kept") {
            const { discard } = outcome;
            showToast(outcome.message, "error", {
              action: {
                label: "Discard",
                onClick: () => {
                  void discard().then(() => {
                    showToast("File discarded.", "info");
                  });
                },
              },
            });
            return;
          }
          showToast(outcome.message, outcome.kind === "added" ? "success" : "error");
          if (outcome.kind === "added") router.push(outcome.href);
        });
      }),
    [canWrite, router],
  );

  return null;
}
