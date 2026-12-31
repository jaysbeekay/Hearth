"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { showToast } from "@/components/Toast";
import { saveSharedFileToInbox } from "@/lib/actions/import";
import { takeSharedFiles, watchSharedFiles } from "@/lib/nativeShare";

// A page where something may be half-typed. Not every editor is a <form>:
// the upload review keeps its fields in plain inputs.
const EDITING =
  "main form, main textarea, main input:not([type=hidden], [type=file], [type=search], [type=checkbox], [type=radio])";

/**
 * #1112 — in the phone app, uploads a file sent to Hearth from another app
 * ("Open in Hearth", Share) to the Inbox, says so, and opens the Inbox, or
 * offers to on a page with a form or fields. One that couldn't be uploaded stays on
 * the phone, with the choice to discard it.
 */
export function SharedFileIntake({ canWrite }: { canWrite: boolean }) {
  const router = useRouter();

  useEffect(
    () =>
      watchSharedFiles(() => {
        void takeSharedFiles(saveSharedFileToInbox, canWrite, (outcome) => {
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
          if (outcome.kind === "refused") {
            showToast(outcome.message, "error");
            return;
          }
          const { href } = outcome;
          // Coming back to the app is what starts the upload, so the member
          // may be halfway through a form: leave them there, with a way over.
          if (document.querySelector(EDITING)) {
            showToast(outcome.message, "success", {
              action: {
                label: "Open Inbox",
                onClick: () => {
                  router.push(href);
                },
              },
            });
            return;
          }
          showToast(outcome.message, "success");
          router.push(href);
        });
      }),
    [canWrite, router],
  );

  return null;
}
