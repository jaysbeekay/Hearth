"use client";

import { useEffect, useState, useTransition } from "react";
import { BellRing } from "lucide-react";
import { refreshPushSubscription, removePushSubscription, savePushSubscription, sendPushTest } from "@/lib/actions/push";
import { FormMessage } from "@/components/FormMessage";
import { checkNativePush, turnOffNativePush, turnOnNativePush, type NativePushDeps } from "@/lib/nativePush";
import { useDeviceNotificationsOff } from "@/components/OnForThisPhone";
import { deviceRemindersUser, turnOffDeviceReminders } from "@/lib/nativeReminders";
import { NOTIFICATIONS_OFF } from "@/lib/notifications/reminderSummary";
import { buttonClass } from "@/lib/ui";

type Message = { error?: string; success?: string } | null;

export const nativePushDeps: NativePushDeps = {
  save: savePushSubscription,
  refresh: refreshPushSubscription,
  remove: removePushSubscription,
  turnOffLocal: turnOffDeviceReminders,
};

const deps = nativePushDeps;

async function turnOffLocal(): Promise<Message> {
  await turnOffDeviceReminders();
  return { success: "Reminders are off for this phone." };
}

const message = (error: unknown, fallback: string): Message => ({ error: error instanceof Error && error.message ? error.message : fallback });

/**
 * #1082 — "Notify this phone" in a phone app that can take true push: the
 * server sends each Reminder as it comes due, through the app's relay, so it
 * arrives with Hearth closed and reflects what other members changed.
 */
export function NativePushToggle({ userId }: { userId: string }) {
  const [status, setStatus] = useState<"checking" | "on" | "local" | "off">("checking");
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
        if (cancelled) return;
        // Turned on in a build without push: still scheduled by the app.
        setStatus(next === "off" && deviceRemindersUser() === userId ? "local" : next);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // #898 — turned on here, then off in the phone's own Settings.
  const blocked = useDeviceNotificationsOff() && status !== "off" && status !== "checking";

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

  function sendTest() {
    run(sendPushTest, "Couldn't send a test notification.");
  }
  function turnOff() {
    run(() => turnOffNativePush(deps), "Couldn't turn reminders off.", "off");
  }
  function turnOn() {
    run(() => turnOnNativePush(userId, deps), "This phone couldn't turn on reminders.", "on");
  }
  function stopLocal() {
    run(turnOffLocal, "Couldn't turn reminders off.", "off");
  }

  return (
    <div className="space-y-2" data-testid="native-push">
      <p className="text-sm">
        {blocked
          ? NOTIFICATIONS_OFF
          : status === "on"
            ? "Reminders are on for this phone."
            : status === "local"
              ? "Reminders are on for this phone, scheduled each time you open Hearth."
              : "Get reminders as notifications on this phone."}
      </p>
      {status !== "checking" && (
        <div className="flex flex-wrap gap-2">
          {status === "on" ? (
            <>
              {!blocked && (
                <button type="button" className={buttonClass("secondary")} disabled={pending} onClick={sendTest}>
                  Send test
                </button>
              )}
              <button type="button" className={buttonClass("quiet")} disabled={pending} onClick={turnOff}>
                Turn off
              </button>
            </>
          ) : status === "local" ? (
            <>
              {!blocked && (
                <button type="button" className={buttonClass("secondary")} disabled={pending} onClick={turnOn}>
                  Send them from the server
                </button>
              )}
              <button type="button" className={buttonClass("quiet")} disabled={pending} onClick={stopLocal}>
                Turn off
              </button>
            </>
          ) : (
            <button type="button" className={buttonClass("primary")} disabled={pending} onClick={turnOn}>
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
