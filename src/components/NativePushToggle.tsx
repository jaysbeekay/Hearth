"use client";

import { useEffect, useState, useTransition } from "react";
import { BellRing } from "lucide-react";
import { refreshPushSubscription, removePushSubscription, savePushSubscription, sendPushTest } from "@/lib/actions/push";
import { FormMessage } from "@/components/FormMessage";
import { checkNativePush, turnOffNativePush, turnOnNativePush, type NativePushDeps } from "@/lib/nativePush";
import { turnOffDeviceReminders } from "@/lib/nativeReminders";
import { buttonClass } from "@/lib/ui";

type Message = { error?: string; success?: string } | null;

export const nativePushDeps: NativePushDeps = {
  save: savePushSubscription,
  refresh: refreshPushSubscription,
  remove: removePushSubscription,
  turnOffLocal: turnOffDeviceReminders,
};

const deps = nativePushDeps;

const message = (error: unknown, fallback: string): Message => ({ error: error instanceof Error && error.message ? error.message : fallback });

/**
 * #1082 — "Notify this phone" in a phone app that can take true push: the
 * server sends each Reminder as it comes due, through the app's relay, so it
 * arrives with Hearth closed and reflects what other members changed.
 */
export function NativePushToggle({ userId }: { userId: string }) {
  const [status, setStatus] = useState<"checking" | "on" | "off">("checking");
  const [state, setState] = useState<Message>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    checkNativePush(userId, deps)
      .catch((error: unknown) => {
        // Not silently "off": say why it couldn't be checked.
        if (!cancelled) setState(message(error, "Couldn't check reminders on this phone."));
        return "off" as const;
      })
      .then((next) => {
        if (!cancelled) setStatus(next);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  function run(action: () => Promise<Message>, fallback: string, after?: "on" | "off") {
    startTransition(async () => {
      try {
        const result = await action();
        setState(result);
        if (after && !result?.error) setStatus(after);
      } catch (error) {
        setState(message(error, fallback));
      }
    });
  }

  return (
    <div className="space-y-2" data-testid="native-push">
      <p className="text-sm">{status === "on" ? "Reminders are on for this phone." : "Get reminders as notifications on this phone."}</p>
      {status !== "checking" && (
        <div className="flex flex-wrap gap-2">
          {status === "on" ? (
            <>
              <button type="button" className={buttonClass("secondary")} disabled={pending} onClick={() => run(sendPushTest, "Couldn't send a test notification.")}>
                Send test
              </button>
              <button type="button" className={buttonClass("quiet")} disabled={pending} onClick={() => run(() => turnOffNativePush(deps), "Couldn't turn reminders off.", "off")}>
                Turn off
              </button>
            </>
          ) : (
            <button type="button" className={buttonClass("primary")} disabled={pending} onClick={() => run(() => turnOnNativePush(userId, deps), "This phone couldn't turn on reminders.", "on")}>
              <BellRing size={16} aria-hidden />
              {pending ? "Turning on…" : "Notify this phone"}
            </button>
          )}
        </div>
      )}
      <p className="text-xs text-muted">The server sends each one as it comes due, so they arrive even when Hearth is closed.</p>
      <FormMessage attempt={state} error={state?.error} success={state?.success} />
    </div>
  );
}
