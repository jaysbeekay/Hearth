"use client";

import { Capacitor } from "@capacitor/core";
import { ArrowLeftRight } from "lucide-react";
import { useHasMounted } from "@/lib/useHasMounted";

// The app catches this address and asks the person to confirm (asksForChooser
// in ServerUrlRules, iOS and Android). It opens no page of its own.
const CHOOSE_SERVER_URL = "hearth-app://choose-server";

/**
 * #1148 — the way back to the phone app's first screen, from a connected
 * server's pages. Shown only in the app. This page can only ask: it never
 * learns or sets the server's address.
 */
export function ChangeServerLink({ className }: { className: string }) {
  const mounted = useHasMounted();
  if (!mounted || !Capacitor.isNativePlatform()) return null;
  return (
    <a href={CHOOSE_SERVER_URL} className={className}>
      <ArrowLeftRight size={16} />
      Change server or mode
    </a>
  );
}
