"use client";

import { usePathname } from "next/navigation";
import { Plus } from "lucide-react";
import { useCanWrite } from "@/components/CanWriteProvider";
import { hidesAdd } from "@/lib/addChoices";
import { buttonClass } from "@/lib/ui";

// Kept apart from the sheet itself (AddSheet.tsx), so the sidebar and top bar
// don't pull in the sheet's upload action with their button.
export const ADD_OPEN_EVENT = "hearth:open-add";

export function openAddSheet() {
  window.dispatchEvent(new Event(ADD_OPEN_EVENT));
}

/**
 * Opens the Add sheet. Read-only members can't write, so they get no button
 * (#400), and a screen that is already a form shows none.
 */
export function AddButton({ className, iconOnly = false }: { className?: string; iconOnly?: boolean }) {
  const canWrite = useCanWrite();
  const pathname = usePathname();
  if (!canWrite || hidesAdd(pathname)) return null;
  return (
    <button type="button" onClick={openAddSheet} aria-label={iconOnly ? "Add" : undefined} className={className ?? buttonClass("primary")}>
      <Plus size={iconOnly ? 20 : 16} />
      {!iconOnly && "Add"}
    </button>
  );
}
