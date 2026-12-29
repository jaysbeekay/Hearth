import Link from "next/link";
import { ChevronDown, Plus } from "lucide-react";
import { DetailOverflowMenu } from "@/components/DetailOverflowMenu";
import { cn } from "@/lib/utils";
import { buttonClass, menuItemClass, overlayClass } from "@/lib/ui";

export interface ListPageAction {
  href: string;
  label: string;
  /** "primary" is an Add button with a + icon; "secondary" a plain bordered link. */
  variant?: "primary" | "secondary";
  online?: boolean;
}

// The heading row every list page shares (#369). From `md` up it is one row:
// heading on the left, Export ▾ and the page's button on the right. Below
// `md` the heading keeps its own line with Export tucked into the ⋮ menu
// beside it, and the button drops underneath at full width, so nothing
// wraps on a 360px phone. Callers leave `action` out for read-only members.
// `description` is an optional one-line note under the heading, for a name
// broader than it looks (Contracts also holds insurance policies).
export function ListPageHeader({
  title,
  description,
  exportPath,
  action,
  children,
}: {
  title: string;
  /** One line under the heading saying what kinds of record the page holds. */
  description?: string;
  /** e.g. "/api/export/contracts"; the CSV and PDF links add ?format=. */
  exportPath?: string;
  action?: ListPageAction;
  /** The page's button when it isn't a link, e.g. one that opens a dialog. */
  children?: React.ReactNode;
}) {
  const online = action?.online ?? true;
  return (
    <div
      className={cn(
        "space-y-3 md:flex md:justify-between md:gap-4 md:space-y-0",
        // With a description under it, the buttons line up with the heading
        // itself rather than the centre of the heading and description.
        description ? "md:items-start" : "md:items-center",
      )}
    >
      <div className="min-w-0">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-2xl font-medium">{title}</h1>
          {exportPath && (
            <div className="md:hidden">
              <DetailOverflowMenu label="More list actions">
                <a href={`${exportPath}?format=csv`} download className={menuItemClass()}>
                  Export CSV
                </a>
                <a href={`${exportPath}?format=pdf`} download className={menuItemClass()}>
                  Export PDF
                </a>
              </DetailOverflowMenu>
            </div>
          )}
        </div>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      {(exportPath || action || children) && (
        <div className={cn("items-center gap-2", action || children ? "flex" : "hidden md:flex")}>
          {exportPath && (
            <details className="relative hidden md:block">
              <summary className={buttonClass("secondary", {}, "list-none")}>
                Export <ChevronDown size={16} />
              </summary>
              <div className={overlayClass("absolute right-0 z-10 mt-1 w-28 overflow-hidden")}>
                <a href={`${exportPath}?format=csv`} download className={menuItemClass()}>CSV</a>
                <a href={`${exportPath}?format=pdf`} download className={menuItemClass()}>PDF</a>
              </div>
            </details>
          )}
          {action && (
            <Link
              href={action.href}
              aria-disabled={!online}
              tabIndex={!online ? -1 : undefined}
              className={cn(
                buttonClass(action.variant === "secondary" ? "secondary" : "primary", { online }),
                "w-full justify-center whitespace-nowrap md:w-auto",
              )}
            >
              {action.variant !== "secondary" && <Plus size={16} />}
              {action.label}
            </Link>
          )}
          {children}
        </div>
      )}
    </div>
  );
}
