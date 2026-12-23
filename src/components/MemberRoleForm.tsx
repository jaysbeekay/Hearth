"use client";

import { useActionState, useState } from "react";
import { updateMemberRole, type ActionState } from "@/lib/actions/auth";
import { SelectWrapper, selectClass } from "@/components/SelectWrapper";
import { FormMessage } from "@/components/FormMessage";
import { ROLE_DESCRIPTIONS } from "@/lib/utils";
import { SubmitButton } from "@/components/SubmitButton";

export function MemberRoleForm({ userId, role, name }: { userId: string; role: string; name: string }) {
  const [state, formAction] = useActionState<ActionState, FormData>(
    updateMemberRole.bind(null, userId),
    null,
  );
  const [selectedRole, setSelectedRole] = useState(role);

  return (
    <div className="flex flex-col gap-1 @lg:items-end">
      <form action={formAction} className="flex items-center gap-2">
        <SelectWrapper>
          <select
            name="role"
            defaultValue={role}
            onChange={(e) => setSelectedRole(e.target.value)}
            aria-label={`Role for ${name}`}
            className={selectClass}
          >
            <option value="MEMBER">Member</option>
            <option value="ADMIN">Admin</option>
            <option value="READONLY">Read-only</option>
          </select>
        </SelectWrapper>
        <SubmitButton variant="secondary">Save</SubmitButton>
      </form>
      {/* #291 — explains the role at the point of changing it, not just its name. */}
      <p className="text-xs text-muted @lg:max-w-48 @lg:text-right">{ROLE_DESCRIPTIONS[selectedRole]}</p>
      <FormMessage attempt={state} error={state?.error} success={state?.success} />
    </div>
  );
}
