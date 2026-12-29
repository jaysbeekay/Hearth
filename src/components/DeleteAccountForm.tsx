"use client";

import { useActionState } from "react";
import { deleteOwnAccount, type ActionState } from "@/lib/actions/auth";
import { FormMessage } from "@/components/FormMessage";
import { SubmitButton } from "@/components/SubmitButton";
import { inputClass } from "@/components/SelectWrapper";
import { clearOfflineData } from "@/lib/offlineSession";

async function deleteAndLeave(prevState: ActionState, formData: FormData): Promise<ActionState> {
  const result = await deleteOwnAccount(prevState, formData);
  if (result?.error) return result;
  // As Sign out does: nothing of the member's stays on this device, and a
  // full page load, so Back can't show their pages.
  await clearOfflineData();
  window.location.replace("/login?accountDeleted=1");
  return result;
}

export function DeleteAccountForm() {
  const [state, formAction] = useActionState<ActionState, FormData>(deleteAndLeave, null);

  return (
    <form action={formAction} className="space-y-3">
      <div className="space-y-1">
        <label htmlFor="deleteAccountPassword" className="text-sm font-medium">
          Current password
        </label>
        <input
          id="deleteAccountPassword"
          name="password"
          type="password"
          required
          autoComplete="current-password"
          className={inputClass}
        />
      </div>
      <FormMessage attempt={state} error={state?.error} />
      <SubmitButton variant="secondary" destructive pendingText="Deleting…">
        Delete my account
      </SubmitButton>
    </form>
  );
}
