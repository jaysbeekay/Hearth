"use client";

import { useActionState, useRef, useState } from "react";
import { setMemberPassword, type ActionState } from "@/lib/actions/auth";
import { SubmitButton } from "@/components/SubmitButton";
import { FormMessage } from "@/components/FormMessage";
import { inputClass } from "@/components/SelectWrapper";
import { buttonClass } from "@/lib/ui";

/** #939 — an admin sets a new temporary password for a member, when there's no email for a reset link. */
export function MemberPasswordForm({ userId, name }: { userId: string; name: string }) {
  const [state, formAction] = useActionState<ActionState, FormData>(
    setMemberPassword.bind(null, userId),
    null,
  );
  const [open, setOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const inputId = `member-password-${userId}`;
  const hintId = `${inputId}-hint`;

  function close() {
    setOpen(false);
    // Back to the button that opened it, once it has rendered again.
    requestAnimationFrame(() => toggleRef.current?.focus());
  }

  if (!open) {
    return (
      <button
        ref={toggleRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Set new password for ${name}`}
        className={buttonClass("quiet", {}, "-ml-3")}
      >
        Set new password
      </button>
    );
  }

  return (
    <form action={formAction} className="w-full space-y-2">
      <label htmlFor={inputId} className="text-sm font-medium">
        New temporary password for {name}
      </label>
      <input
        id={inputId}
        name="password"
        type="password"
        required
        minLength={8}
        autoComplete="new-password"
        autoFocus
        aria-describedby={hintId}
        className={inputClass}
      />
      <p id={hintId} className="text-xs text-muted">
        Signs {name} out everywhere and removes their passkeys. They choose their own password when they next sign in.
      </p>
      <FormMessage attempt={state} error={state?.error} success={state?.success} />
      <div className="flex gap-2">
        <SubmitButton variant="secondary">Set password</SubmitButton>
        <button type="button" onClick={close} className={buttonClass("quiet")}>
          Close
        </button>
      </div>
    </form>
  );
}
