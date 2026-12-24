"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import {
  deviceNotificationsOff,
  deviceRemindersAvailable,
  deviceRemindersUser,
  watchDeviceNotifications,
} from "@/lib/nativeReminders";

// #796 — Phone reminders are scheduled by the phone itself and the server
// isn't told, so only the phone knows they're on. The signed-in member comes
// from the (app) layout, because they count only for whoever turned them on.
const MemberIdContext = createContext<string | null>(null);

export function MemberIdProvider({ userId, children }: { userId: string; children: React.ReactNode }) {
  return <MemberIdContext.Provider value={userId}>{children}</MemberIdContext.Provider>;
}

// They're turned on and off on another page, so each mount reads them afresh.
const subscribe = () => () => {};

/** Whether the phone's own Settings have notifications off for Hearth (#898). False in a browser. */
export function useDeviceNotificationsOff(): boolean {
  return useSyncExternalStore(watchDeviceNotifications, deviceNotificationsOff, () => false);
}

/**
 * "On for this phone" (or `label`) where the signed-in member's Phone reminders are on
 * here, or `offLabel` while the phone's Settings have notifications off; otherwise `children`, which say Reminders aren't set up. The server
 * render can't know, so it says the same as a browser.
 */
export function UnlessOnForThisPhone({
  label = "On for this phone",
  offLabel = "Off in the phone's Settings",
  className,
  children,
}: {
  label?: string;
  offLabel?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const userId = useContext(MemberIdContext);
  const on = useSyncExternalStore(
    subscribe,
    () => userId != null && deviceRemindersAvailable() && deviceRemindersUser() === userId,
    () => false,
  );
  const off = useDeviceNotificationsOff();
  return on ? <span className={className}>{off ? offLabel : label}</span> : <>{children}</>;
}
