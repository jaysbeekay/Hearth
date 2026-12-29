"use client";

import { useActionState, useId, useRef, useState } from "react";
import { setMemberPassword, type ActionState } from "@/lib/actions/auth";
import { Dialog } from "@/components/Dialog";
import { FormMessage } from "@/components/FormMessage";
import { SubmitButton } from "@/components/SubmitButton";
import { showToast } from "@/components/Toast";
import { buttonClass, inputClass, sectionHeadingClass } from "@/lib/ui";

// #939 — for a member or read-only user who can't sign in: the admin sets a
// temporary password, and the member chooses their own at next sign-in.
export function SetMemberPasswordForm({ userId, name }: { userId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const textId = useId();
  const passwordId = useId();
  const adminPasswordId = useId();

  function close() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  const [state, formAction, pending] = useActionState<ActionState, FormData>(async (previous, formData) => {
    const result = await setMemberPassword(userId, previous, formData);
    if (result?.success) {
      showToast(result.success);
      close();
    }
    return result;
  }, null);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setOpen(true);
        }}
        aria-label={`Set new password for ${name}`}
        className={buttonClass("secondary")}
      >
        Set new password
      </button>
      <Dialog open={open} onClose={close} disableClose={pending} labelledBy={headingId} describedBy={textId}>
        <h2 id={headingId} className={sectionHeadingClass()}>
          Set a new password for {name}
        </h2>
        <p id={textId} className="mt-1 text-sm text-muted">
          {name} is signed out everywhere and chooses their own password when they next sign in. Their passkeys
          and two-factor stay as they are; any reset or invitation link they still have stops working.
        </p>
        <form action={formAction} className="mt-4 space-y-3">
          <div className="space-y-1">
            <label htmlFor={passwordId} className="text-sm font-medium">
              Temporary password
            </label>
            <input
              id={passwordId}
              name="password"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              className={inputClass}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={adminPasswordId} className="text-sm font-medium">
              Your own password
            </label>
            <input
              id={adminPasswordId}
              name="adminPassword"
              type="password"
              required
              autoComplete="current-password"
              className={inputClass}
            />
          </div>
          <FormMessage attempt={state} error={state?.error} />
          <div className="flex justify-end gap-2">
            <button type="button" onClick={close} disabled={pending} className={buttonClass("secondary")}>
              Cancel
            </button>
            <SubmitButton pendingText="Setting…">Set password</SubmitButton>
          </div>
        </form>
      </Dialog>
    </>
  );
}
