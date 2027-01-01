import { getNavItems, ITEMS_NAV_ITEM } from "@/components/nav-items";
import { DOCUMENTS_TABS } from "@/lib/routeLabels";

// #819 — Upload is opened from several pages, so its back link returns to the
// one the member came from. Only the pages listed here are accepted: anything
// else in ?from=, an outside address included, falls back to Documents.
const DEFAULT_ORIGIN = { href: "/documents", label: "Documents" };

const ORIGINS = new Map<string, string>([
  ...getNavItems(new Set(), false).map(({ href, label }) => [href, label] as const),
  // The Items list (#380), which takes the Warranties entry's place once Items are switched on.
  [ITEMS_NAV_ITEM.href, ITEMS_NAV_ITEM.label],
  [DOCUMENTS_TABS.all.href, DEFAULT_ORIGIN.label],
  [DOCUMENTS_TABS.inbox.href, DOCUMENTS_TABS.inbox.label],
]);

/** The link to Upload from the page at `from`. */
export function uploadHref(from: string): string {
  return `/import?from=${encodeURIComponent(from)}`;
}

/** Upload's BackLink props for its ?from= parameter. */
export function uploadBackLink(from: unknown): { href: string; label: string } {
  if (typeof from !== "string") return DEFAULT_ORIGIN;
  const label = ORIGINS.get(from);
  return label ? { href: from, label } : DEFAULT_ORIGIN;
}
