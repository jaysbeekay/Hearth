"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import { deviceRemindersAvailable, deviceRemindersUser } from "@/lib/nativeReminders";

// #796 — Phone reminders are scheduled by the phone itself and the server
// isn't told, so only the phone knows they're on. The signed-in member comes
// from the (app) layout, because they count only for whoever turned them on.
const MemberIdContext = createContext<string | null>(null);

export function MemberIdProvider({ userId, children }: { userId: string; children: React.ReactNode }) {
  return <MemberIdContext.Provider value={userId}>{children}</MemberIdContext.Provider>;
}

// They're turned on and off on another page, so each mount reads them afresh.
const subscribe = () => () => {};

/**
 * "On for this phone" (or `label`) where the signed-in member's Phone reminders are on
 * here; otherwise `children`, which say Reminders aren't set up. The server
 * render can't know, so it says the same as a browser.
 */
export function UnlessOnForThisPhone({
  label = "On for this phone",
  className,
  children,
}: {
  label?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const userId = useContext(MemberIdContext);
  const on = useSyncExternalStore(
    subscribe,
    () => userId != null && deviceRemindersAvailable() && deviceRemindersUser() === userId,
    () => false,
  );
  return on ? <span className={className}>{label}</span> : <>{children}</>;
}
