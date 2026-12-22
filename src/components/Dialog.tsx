"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useHasMounted } from "@/lib/useHasMounted";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { dialogPanelClass } from "@/lib/ui";

// Every open Dialog, oldest first; the last one is on top.
const openDialogs: object[] = [];

// Shared modal/sheet primitive (#297) — every hand-rolled overlay in the app
// (ConfirmForm, BottomNav's "More" sheet,
// DetailOverflowMenu's mobile sheet) used to reimplement its own portal,
// backdrop, and Escape handling with no focus trap, no initial focus, and no
// focus restore. This centralizes that behavior; callers only supply the
// panel's own visual chrome (centered card vs bottom sheet)
// via `panelClassName`.
export function Dialog({
  open,
  onClose,
  label,
  labelledBy,
  describedBy,
  role = "dialog",
  panelClassName = dialogPanelClass(),
  backdropClassName = "fixed inset-0 z-50 flex items-center justify-center bg-black/40 overlay-inset",
  disableClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  role?: "dialog" | "alertdialog";
  panelClassName?: string;
  backdropClassName?: string;
  // Suppresses Escape/backdrop-click close — for a confirm dialog mid-submit.
  disableClose?: boolean;
  children: React.ReactNode;
}) {
  const mounted = useHasMounted();
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, open);

  // Registered while open, in opening order, so Escape closes only the
  // topmost dialog — e.g. the sign-out confirmation, not the More sheet it
  // was opened from (#424 review).
  const stackEntryRef = useRef<object | null>(null);
  useEffect(() => {
    if (!open) return;
    const entry = {};
    stackEntryRef.current = entry;
    openDialogs.push(entry);
    return () => {
      const index = openDialogs.indexOf(entry);
      if (index !== -1) openDialogs.splice(index, 1);
      stackEntryRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // #618 — an Escape a toast already handled is not for the dialog.
      if (e.key !== "Escape" || e.defaultPrevented || disableClose) return;
      if (openDialogs.at(-1) !== stackEntryRef.current) return;
      onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, disableClose, onClose]);

  if (!mounted || !open) return null;

  return createPortal(
    <div className={backdropClassName} onClick={() => !disableClose && onClose()}>
      <div
        ref={panelRef}
        role={role}
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        className={panelClassName}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}
