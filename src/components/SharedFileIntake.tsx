"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { showToast } from "@/components/Toast";
import { saveToInbox } from "@/lib/actions/import";
import { takeSharedFile, watchSharedFiles } from "@/lib/nativeShare";

/**
 * #1112 — in the phone app, uploads a file sent to Hearth from another app
 * ("Open in Hearth", Share) to the Inbox, says so, and opens the Inbox.
 */
export function SharedFileIntake({ canWrite }: { canWrite: boolean }) {
  const router = useRouter();

  useEffect(
    () =>
      watchSharedFiles(() => {
        void takeSharedFile(saveToInbox, canWrite)
          .then((outcome) => {
            if (outcome.kind === "none") return;
            showToast(outcome.message, outcome.kind === "added" ? "success" : "error");
            if (outcome.kind === "added") router.push(outcome.href);
          })
          .catch(() => {
            showToast("Hearth couldn't read the file that was sent to it.", "error");
          });
      }),
    [canWrite, router],
  );

  return null;
}
