"use client";

import { createContext, useContext, useLayoutEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { buttonClass } from "@/lib/ui";

interface Back {
  href: string;
  label: string;
}

const BackContext = createContext<Back | null>(null);
const SetBackContext = createContext<(back: Back | null) => void>(() => {});

/**
 * #816 — on phones the page's back link shows in the top bar, which the (app)
 * layout renders outside the page. BackLink hands it over through here.
 */
export function BackLinkProvider({ children }: { children: React.ReactNode }) {
  const [back, setBack] = useState<Back | null>(null);
  return (
    <SetBackContext.Provider value={setBack}>
      <BackContext.Provider value={back}>{children}</BackContext.Provider>
    </SetBackContext.Provider>
  );
}

/**
 * The one back link (#362). `label` is the destination's name as the user
 * sees it elsewhere: the nav label for a list page ("Contracts",
 * "Warranties", "Settings") or the record's own name for a detail page.
 * The component adds "Back to", so every back link reads the same way.
 */
export function BackLink({ href, label }: Back) {
  const setBack = useContext(SetBackContext);
  // A layout effect, so moving between pages never paints the wrong bar.
  useLayoutEffect(() => {
    setBack({ href, label });
    return () => {
      setBack(null);
    };
  }, [href, label, setBack]);

  return (
    <Link
      href={href}
      data-back-link
      className="hidden min-h-11 items-center gap-1 text-sm text-muted hover:text-foreground md:inline-flex"
    >
      <ArrowLeft size={16} aria-hidden />
      Back to {label}
    </Link>
  );
}

/** The current page's back link as the phone top bar's arrow, or nothing. */
export function TopBarBackLink() {
  const back = useContext(BackContext);
  if (!back) return null;
  return (
    <Link
      href={back.href}
      aria-label={`Back to ${back.label}`}
      className={buttonClass("quiet", { icon: true }, "-ml-2 text-muted")}
    >
      <ArrowLeft size={20} aria-hidden />
    </Link>
  );
}
