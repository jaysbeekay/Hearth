"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { MoreHorizontal, X, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { getNavItems, isFooterNavActive, footerNavCurrent, FOOTER_NAV_ENTRIES, ITEMS_NAV_ITEM, WARRANTIES_HREF } from "@/components/nav-items";
import type { ModuleKey } from "@/lib/modules/registry";
import { ChangeServerLink } from "@/components/ChangeServerLink";
import { Dialog } from "@/components/Dialog";
import { InboxCountBadge, InboxCountText } from "@/components/InboxCountBadge";
import { SignOutButton } from "@/components/SignOutButton";
import { Avatar } from "@/components/AccountMenu";
import { versionLabel } from "@/lib/account";
import { sheetClass, buttonClass, tabActiveClass } from "@/lib/ui";
import { navCurrent } from "@/lib/navCurrent";

function isActive(href: string, pathname: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

// Fixed regardless of how many modules are enabled — everything else
// (Documents, Spending, module items, Settings) lives in the "More" sheet so
// the bar never grows past 5 slots on small screens. #372: Upcoming takes the
// fourth slot ("when is X due?" is what most members open the app for);
// Documents, with its Inbox count, is one tap away in More, and capturing a
// document stays on the camera button.
const PRIMARY_HREFS = ["/dashboard", "/contracts", "/products", "/calendar"];

// Five equal tabs, until a narrow phone needs the longer labels' room (#887).
// Android's font size setting can make the labels wider than the screen. The
// first four are then cut short: LABEL_CLASS caps each one so that, with 2px a
// side, they always leave More its 44px (60px = 44 + 4 × 4).
// The label is 12px on a 16px line, as text-xs. In the iPhone app it follows
// the phone's text size up to 14px and no further, so five names still fit (#815).
const TAB_CLASS =
  "flex flex-1 flex-col items-center gap-1 whitespace-nowrap px-0.5 py-2.5 text-[min(0.75rem,14px)] leading-[calc(4/3)] font-medium";
const LABEL_CLASS = "max-w-[calc((100vw-60px)/4)] truncate";

function MoreLink({
  href,
  label,
  icon: Icon,
  active,
  badge,
  srText,
  current,
}: {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  badge?: React.ReactNode;
  /** Read out after the label. */
  srText?: React.ReactNode;
  /** aria-current: navCurrent() for most links, footerNavCurrent() for the footer's. */
  current: "page" | "true" | undefined;
}) {
  return (
    <Link
      href={href}
      aria-current={current}
      className={cn(
        "flex flex-col items-center gap-1.5 whitespace-nowrap rounded-lg p-3 text-xs font-medium",
        active ? cn(tabActiveClass, "bg-accent/10") : "text-muted hover:bg-hover",
      )}
    >
      <span className="relative">
        <Icon size={20} />
        {badge}
      </span>
      {label}
      {srText}
    </Link>
  );
}

// The only navigation on phones (#407): this bar plus its More sheet. The
// sheet holds every destination the bar doesn't, plus the account's Sign
// out, so it matches the desktop sidebar. Upload and the Inbox aren't nav
// entries: Upload is a page-header action on Dashboard and Documents (#401),
// and the Inbox is a tab on Documents, whose bar tab carries its count.
export function BottomNav({
  enabledModules,
  chatConfigured,
  itemsCanonical = false,
  inboxCount,
  userName,
  userEmail,
}: {
  enabledModules: ModuleKey[];
  chatConfigured: boolean;
  /** #380 — Items are switched on: the nav shows Items in the Warranties entry's place. */
  itemsCanonical?: boolean;
  inboxCount: number;
  userName: string;
  userEmail: string;
}) {
  const pathname = usePathname();
  const [moreOpen, setMoreOpen] = useState(false);
  const items = getNavItems(new Set(enabledModules), chatConfigured, itemsCanonical);
  const version = versionLabel();

  // Close automatically on route change (link click).
  const [prevPathname, setPrevPathname] = useState(pathname);
  if (pathname !== prevPathname) {
    setPrevPathname(pathname);
    setMoreOpen(false);
  }

  const primaryHrefs = itemsCanonical
    ? PRIMARY_HREFS.map((href) => (href === WARRANTIES_HREF ? ITEMS_NAV_ITEM.href : href))
    : PRIMARY_HREFS;
  const primary = primaryHrefs.map((href) => items.find((i) => i.href === href)).filter(
    (i): i is NonNullable<typeof i> => i != null,
  );
  const overflow = items.filter((i) => !primaryHrefs.includes(i.href));
  const overflowModules = overflow.filter((i) => i.group === "modules");
  const overflowTools = overflow.filter((i) => i.group === "tools");
  const overflowActive =
    overflow.some((i) => isActive(i.href, pathname)) ||
    FOOTER_NAV_ENTRIES.some(({ key }) => isFooterNavActive(key, pathname));
  const inboxBadge = <InboxCountBadge count={inboxCount} className="absolute -right-3 -top-1.5" />;

  return (
    <>
      <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] md:hidden">
        {primary.map(({ href, label, icon: Icon }) => {
          const active = isActive(href, pathname);
          return (
            <Link
              key={href}
              href={href}
              aria-current={navCurrent(href, pathname)}
              className={cn(TAB_CLASS, active ? tabActiveClass : "text-muted")}
            >
              <span className="relative">
                <Icon size={20} />
              </span>
              <span className={LABEL_CLASS}>{label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => {
            setMoreOpen(true);
          }}
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          className={cn(TAB_CLASS, "min-w-11", overflowActive ? tabActiveClass : "text-muted")}
        >
          <span className="relative">
            <MoreHorizontal size={20} />
            {inboxBadge}
          </span>
          <span className="max-w-full truncate">More</span>{" "}
          <span className="sr-only">navigation options{inboxCount > 0 && `, ${inboxCount} in Inbox`}</span>
        </button>
      </nav>

      <Dialog
        open={moreOpen}
        onClose={() => {
          setMoreOpen(false);
        }}
        label="More navigation options"
        backdropClassName="fixed inset-0 z-40 flex items-end bg-black/40 sheet-inset md:hidden"
        panelClassName={sheetClass("max-h-[90dvh] overflow-y-auto p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]")}
      >
        <>
          <div className="mb-3 flex items-center justify-between">
            <span className="text-sm font-medium text-muted">More</span>
            <button
              type="button"
              onClick={() => {
                setMoreOpen(false);
              }}
              aria-label="Close"
              className={buttonClass("quiet", { icon: true })}
            >
              <X size={20} />
            </button>
          </div>
          {overflowModules.length > 0 && (
            <>
              {/* #953 — record types, then the views across them; spacing
                  separates the groups instead of "Modules" and "Tools". */}
              <div className="mb-4 grid grid-cols-3 gap-2">
                {overflowModules.map(({ href, label, icon }) => (
                  <MoreLink
                    key={href}
                    href={href}
                    label={label}
                    icon={icon}
                    active={isActive(href, pathname)}
                    current={navCurrent(href, pathname)}
                  />
                ))}
              </div>
            </>
          )}

          <div className="grid grid-cols-3 gap-2">
            {overflowTools.map(({ href, label, icon }) => (
              <MoreLink
                key={href}
                href={href}
                label={label}
                icon={icon}
                active={isActive(href, pathname)}
                current={navCurrent(href, pathname)}
                srText={href === "/documents" ? <InboxCountText count={inboxCount} /> : undefined}
                badge={href === "/documents" ? inboxBadge : undefined}
              />
            ))}
            {FOOTER_NAV_ENTRIES.map((entry) => {
              const current = footerNavCurrent(entry, pathname);
              return (
                <MoreLink
                  key={entry.key}
                  href={entry.href}
                  label={entry.label}
                  icon={entry.icon}
                  active={current !== undefined}
                  current={current}
                />
              );
            })}
          </div>

          <div className="mt-4 flex items-center justify-between gap-3 border-t border-border pt-3">
            <div className="flex min-w-0 items-center gap-3">
              <Avatar name={userName} email={userEmail} />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{userName}</p>
                <p className="truncate text-xs text-muted">{userEmail}</p>
              </div>
            </div>
            <SignOutButton className="flex min-h-11 shrink-0 items-center gap-2 px-2 text-sm text-muted hover:text-foreground" />
          </div>
          <ChangeServerLink className="mt-1 flex min-h-11 items-center gap-2 text-sm text-muted hover:text-foreground" />
          {version && <p className="mt-2 text-xs text-muted">Version {version}</p>}
        </>
      </Dialog>
    </>
  );
}
