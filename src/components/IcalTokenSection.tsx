"use client";

import { useActionState, useRef } from "react";
import { generateIcalToken, revokeIcalToken, type IcalActionState } from "@/lib/actions/ical";
import { FormMessage } from "@/components/FormMessage";
import { SubmitButton } from "@/components/SubmitButton";
import { bannerClass, buttonClass, cardClass, inputClass, sectionHeadingClass } from "@/lib/ui";
import { cn } from "@/lib/utils";

interface Props {
  // Whether a feed is currently active. The token itself is stored only as a
  // hash, so the server can't send it back — the URL exists client-side just
  // once, in the response to the generate action below.
  hasToken: boolean;
  // Null while APP_URL isn't set (#760): a URL built from the localhost
  // fallback only works on the server itself.
  appUrl: string | null;
  // Rendered inside CalendarSubscribeDialog on /calendar (#368): drops the
  // card chrome and ids the heading for the dialog's aria-labelledby.
  embedded?: boolean;
  // Rendered inside its My account row, which already shows the name: no
  // card chrome and no heading.
  inRow?: boolean;
}

// webcal:// hands the feed straight to the OS calendar app (Apple Calendar,
// Outlook) as a subscription rather than a one-off download.
function webcalUrl(url: string): string {
  return url.replace(/^https?:\/\//, "webcal://");
}

// The Compose file and .env.example default APP_URL to http://localhost:3000
// (#768 review). That works for a calendar on the server itself, so the feed
// is still offered, but a phone subscribing to it gets nothing.
function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
    return host === "localhost" || host.endsWith(".localhost") || host === "::1" || /^127\./.test(host);
  } catch {
    return false;
  }
}

export function IcalTokenSection({ hasToken, appUrl, embedded, inRow }: Props) {
  const [genState, genAction] = useActionState<IcalActionState, FormData>(generateIcalToken, null);
  const [revokeState, revokeAction] = useActionState<IcalActionState, FormData>(
    revokeIcalToken,
    null,
  );
  const inputRef = useRef<HTMLInputElement>(null);

  const justGenerated = appUrl && genState?.token
    ? `${appUrl}/api/ical?token=${genState.token}`
    : null;
  const active = hasToken && !revokeState?.success;

  function copy() {
    if (inputRef.current) {
      navigator.clipboard.writeText(inputRef.current.value).catch(() => {});
    }
  }

  return (
    <section className={embedded || inRow ? undefined : cardClass()}>
      {!inRow && (
        <h2 id={embedded ? "calendar-feed-heading" : undefined} className={sectionHeadingClass("mb-1")}>
          Calendar feed
        </h2>
      )}
      <p className="mb-3 text-sm text-muted">
        Subscribe to your household&apos;s contracts, warranties, and events in any calendar app
        that supports iCal (Apple Calendar, Google Calendar, Outlook, etc.).
      </p>

      {justGenerated && (
        <div className="mb-3 space-y-2">
          <div className="flex gap-2">
            <input
              ref={inputRef}
              readOnly
              value={justGenerated}
              className={cn(inputClass, "font-mono")}
            />
            <button type="button" onClick={copy} className={`shrink-0 ${buttonClass("secondary")}`}>
              Copy
            </button>
          </div>
          <a href={webcalUrl(justGenerated)} className="inline-block text-sm text-accent hover:underline pointer-coarse:-my-1 pointer-coarse:py-3">
            Open in your calendar app
          </a>
          <p className="text-xs text-muted">
            Anyone with this URL can read your household&apos;s calendar, so treat it like a
            password. It isn&apos;t stored in a readable form and won&apos;t be shown again —
            generate a new one if you lose it.
          </p>
        </div>
      )}

      {!appUrl && (
        <p className={bannerClass("neutral", "mb-3 text-sm")}>
          Set APP_URL to the address other devices use to open Hearth, then restart it to create a
          calendar feed. Without it, the feed&apos;s URL would point at localhost, which only works
          on the server itself.{hasToken && " A feed you already subscribed to keeps working."}
        </p>
      )}

      {appUrl && isLoopback(appUrl) && (
        <p className={bannerClass("warning", "mb-3 text-sm")}>
          This feed&apos;s URL uses {new URL(appUrl).host}, so only a calendar app on the computer
          running Hearth can open it. To subscribe from a phone or another computer, set APP_URL
          to the address they use to open Hearth, restart it, then generate a new URL.
        </p>
      )}

      {active && !justGenerated && (
        <p className="mb-3 text-sm text-muted">
          A calendar feed is active. Its URL isn&apos;t stored and can&apos;t be shown again —
          generate a new one to get a fresh URL, which replaces the old one.
        </p>
      )}

      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {appUrl && (
            <form action={genAction}>
              <SubmitButton variant="secondary" pendingText="Generating…">
                {active ? "Generate new URL" : "Create calendar feed"}
              </SubmitButton>
            </form>
          )}
          {active && (
            <form action={revokeAction}>
              <SubmitButton variant="secondary" destructive pendingText="Revoking…">
                Revoke feed
              </SubmitButton>
            </form>
          )}
        </div>
        <FormMessage attempt={genState} error={genState?.error} success={justGenerated ? undefined : genState?.success} />
        <FormMessage attempt={revokeState} error={revokeState?.error} success={revokeState?.success} />
      </div>
    </section>
  );
}
