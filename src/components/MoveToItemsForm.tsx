"use client";

import { useActionState } from "react";
import { moveToItems, type MoveToItemsState } from "@/lib/actions/itemsSwitchOver";
import { SubmitButton } from "@/components/SubmitButton";
import { FormMessage } from "@/components/FormMessage";
import { Field } from "@/components/FormField";
import { inputClass } from "@/components/SelectWrapper";

export function MoveToItemsForm() {
  const [state, formAction] = useActionState<MoveToItemsState, FormData>(moveToItems, null);

  return (
    <form action={formAction} className="space-y-4">
      <FormMessage attempt={state} error={state?.error} field={state?.field} success={state?.success} />
      {state?.problems && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-danger">
          {state.problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      <div className="flex items-start gap-2">
        <input id="backupConfirmed" name="backupConfirmed" type="checkbox" className="mt-0.5 size-4 rounded border-border accent-accent" />
        <label htmlFor="backupConfirmed" className="text-sm">
          I have a backup from today, and nobody else is using Hearth right now.
        </label>
      </div>
      <Field
        label="Missing document files to accept"
        htmlFor="acceptMissingFiles"
        hint="Leave empty unless the move stopped and told you how many files are missing, and you have decided to go on without them."
      >
        <input id="acceptMissingFiles" name="acceptMissingFiles" inputMode="numeric" className={inputClass} placeholder="0" />
      </Field>
      <SubmitButton variant="secondary">Move to items</SubmitButton>
    </form>
  );
}
