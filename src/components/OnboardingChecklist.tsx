"use client";

import Link from "next/link";
import { Check, Circle, FileUp, X } from "lucide-react";
import { useDismissible } from "@/lib/useDismissible";
import { onboardingComplete, onboardingSteps } from "@/lib/onboarding";
import { buttonClass, cardClass, sectionHeadingClass } from "@/lib/ui";
import { uploadHref } from "@/lib/uploadOrigin";

const DISMISS_KEY = "hearth:onboarding-checklist-dismissed";
// #345 — set when the "Review optional modules" step is followed, so a
// household that deliberately wants no optional modules can still complete
// the step (it used to require enabling at least one).
const MODULES_REVIEWED_KEY = "hearth:onboarding-modules-reviewed";

// #811 — in the words someone arrives with, since "insurance" doesn't say
// "contract" to most people. The Contract form opens with the category chosen.
const EVERYDAY_TASKS = [
  { label: "Track car insurance", href: "/contracts/new?category=CAR_INSURANCE" },
  { label: "Track a warranty", href: "/products/new" },
  { label: "Track a contract", href: "/contracts/new" },
];

export function OnboardingChecklist({
  enabledModules,
  memberCount,
  remindersConfigured,
  remindersOff,
}: {
  enabledModules: string[];
  memberCount: number;
  remindersConfigured: boolean;
  remindersOff?: boolean;
}) {
  const [dismissed, dismiss] = useDismissible(DISMISS_KEY);
  const [modulesReviewed, markModulesReviewed] = useDismissible(MODULES_REVIEWED_KEY);

  if (dismissed) return null;

  const steps = onboardingSteps({
    enabledModuleCount: enabledModules.length,
    memberCount,
    remindersConfigured,
    remindersOff,
    modulesReviewed,
  });

  // #617 — once every step is done, a short confirmation instead of a list
  // of struck-through steps. Dismissing it is the same dismissal as the X.
  if (onboardingComplete(steps)) {
    return (
      <section className={cardClass({}, "space-y-3 text-center")}>
        <div className="space-y-1">
          <h2 className={sectionHeadingClass()}>You&apos;re set up</h2>
          <p className="mx-auto max-w-md text-sm text-muted">
            Every getting-started step is done.
          </p>
        </div>
        <button type="button" onClick={dismiss} className={buttonClass("secondary")}>
          Dismiss
        </button>
      </section>
    );
  }

  return (
    <section className={cardClass({}, "relative space-y-4 text-center")}>
      <button
        type="button"
        aria-label="Dismiss getting-started checklist"
        onClick={dismiss}
        className={buttonClass("quiet", { icon: true }, "absolute right-2 top-2 text-muted")}
      >
        <X size={16} />
      </button>

      <div className="space-y-1">
        <h2 className={sectionHeadingClass()}>Add your first document</h2>
        <p className="mx-auto max-w-md text-sm text-muted">
          Drop in a PDF and Hearth fills in the details for you — review and save in seconds.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Link href={uploadHref("/dashboard")} className={buttonClass("primary")}>
          <FileUp size={16} />
          Upload a document
        </Link>
        {EVERYDAY_TASKS.map(({ label, href }) => (
          <Link key={href} href={href} className={buttonClass("secondary")}>
            {label}
          </Link>
        ))}
      </div>

      <ul className="mx-auto max-w-sm space-y-2 text-left">
        {steps.map((step) => (
          <li key={step.label}>
            <Link
              href={step.href}
              onClick={step.key === "modules" ? markModulesReviewed : undefined}
              className={cardClass({ padding: "none", interactive: true }, "flex min-h-11 items-center gap-2 px-3 py-2 text-sm")}
            >
              {step.done ? (
                <Check size={16} className="shrink-0 text-success" />
              ) : (
                <Circle size={16} className="shrink-0 text-muted" />
              )}
              <span className={step.done ? "text-muted line-through" : ""}>{step.label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
