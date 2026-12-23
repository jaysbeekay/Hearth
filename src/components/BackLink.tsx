"use client";

import { createContext, useContext, useId, useLayoutEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { buttonClass } from "@/lib/ui";
import { cn } from "@/lib/utils";

interface Back {
  href: string;
  label: string;
}

/** The back link in the top bar, with the id of the BackLink it came from. */
export interface BarBack extends Back {
  id: string;
}

const BackContext = createContext<BarBack | null>(null);
const SetBackContext = createContext<React.Dispatch<React.SetStateAction<BarBack | null>>>(() => {});

/** Empties the top bar, unless another BackLink has taken it over since. */
export function releaseBack(id: string) {
  return (current: BarBack | null) => (current?.id === id ? null : current);
}

/**
 * #816 — on phones the page's back link shows in the top bar, which the (app)
 * layout renders outside the page. BackLink hands it over through here.
 */
export function BackLinkProvider({ children }: { children: React.ReactNode }) {
  const [back, setBack] = useState<BarBack | null>(null);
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
 *
 * On phones this row is what the server sends, so Back works without scripts;
 * it hides once the top bar has the link.
 */
export function BackLink({ href, label }: Back) {
  const id = useId();
  const setBack = useContext(SetBackContext);
  const inTopBar = useContext(BackContext)?.id === id;
  // A layout effect, so moving between pages swaps both before anything paints.
  useLayoutEffect(() => {
    setBack({ id, href, label });
    return () => {
      setBack(releaseBack(id));
    };
  }, [id, href, label, setBack]);

  return (
    <Link
      href={href}
      data-in-top-bar={inTopBar || undefined}
      className={cn(
        "inline-flex min-h-11 items-center gap-1 text-sm text-muted hover:text-foreground",
        inTopBar && "max-md:hidden",
      )}
    >
      <ArrowLeft size={16} aria-hidden />
      Back to {label}
    </Link>
  );
}

/** The current page's back link as the phone top bar's arrow, or the bar's usual content. */
export function TopBarBackLink({ children }: { children: React.ReactNode }) {
  const back = useContext(BackContext);
  if (!back) return children;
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
