"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { ExpiryBadge } from "@/components/ExpiryBadge";
import type { DueEntry } from "@/lib/dueRecords";
import { cn, formatDate } from "@/lib/utils";
import {
  nextSort,
  sortAnnouncement,
  sortRows,
  SORT_COLUMNS,
  type SortColumn,
  type SortKeys,
  type SortState,
  badgeStatesEndDate,
} from "@/lib/recordSort";

export interface RecordTableRow {
  id: string;
  href: string;
  /** The row's link text: the record's title. */
  title: string;
  /** Muted lines under the title: category, Covers, missing details, docs. */
  details?: string;
  keys: SortKeys;
  provider: React.ReactNode;
  ends: React.ReactNode;
  cost: React.ReactNode;
}

const RIGHT: Partial<Record<SortColumn, true>> = { cost: true };

// table-fixed: the title column takes what is left and truncates, so a long
// title or provider never makes the table scroll sideways. With the
// Assistant panel open at 1280px the table is about 600px wide, which still
// leaves the title about 180px (#772).
const COLUMN_WIDTH: Record<SortColumn, string | undefined> = {
  name: undefined,
  provider: "w-[20%]",
  ends: "w-[10rem]",
  cost: "w-[8.5rem]",
};

// #952 — Contracts and Warranties at desktop widths: one row per record with
// aligned Name, Provider, Ends and Cost columns that sort. The lists keep
// their cards below lg, where this table is hidden (as DocumentsExplorer
// does below md). Between md and lg the sidebar leaves about 460px, too
// narrow for four columns, so the cards stay there.
// Each header is a button, so sorting is keyboard reachable; the sorted
// header carries aria-sort and a polite live region says what changed.
export function RecordTable({
  caption,
  labels,
  rows,
}: {
  caption: string;
  labels: Record<SortColumn, string>;
  rows: RecordTableRow[];
}) {
  const router = useRouter();
  const [sort, setSort] = useState<SortState | null>(null);
  const sorted = sortRows(rows, sort);

  return (
    <Card padding="none" className="hidden lg:block">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border text-left text-xs text-muted">
            {SORT_COLUMNS.map((column) => {
              const active = sort?.column === column;
              const Icon = !active ? ArrowUpDown : sort.direction === "ascending" ? ArrowUp : ArrowDown;
              return (
                <th
                  key={column}
                  scope="col"
                  aria-sort={active ? sort.direction : undefined}
                  className={cn("px-3 py-2 font-medium", COLUMN_WIDTH[column], RIGHT[column] && "text-right")}
                >
                  <button
                    type="button"
                    onClick={() => setSort(nextSort(sort, column))}
                    className={cn(
                      "inline-flex items-center gap-1 rounded hover:text-foreground",
                      active && "text-foreground",
                    )}
                  >
                    {labels[column]}
                    <Icon size={16} aria-hidden />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row) => (
            <tr
              key={row.id}
              // The title is the row's link for the keyboard; a plain click
              // anywhere else on the row opens it too. A modified click and
              // a drag to select text (to copy a provider) are left alone.
              onClick={(event) => {
                if (!isPlainRowClick(event)) return;
                router.push(row.href);
              }}
              className="cursor-pointer border-b border-border align-top last:border-0 hover:bg-accent/5"
            >
              <td className="px-3 py-3">
                <Link href={row.href} className="block truncate font-medium hover:underline" title={row.title}>
                  {row.title}
                </Link>
                {row.details && <p className="mt-0.5 truncate text-xs text-muted">{row.details}</p>}
              </td>
              <td className="truncate px-3 py-3 text-muted" title={row.keys.provider ?? undefined}>
                {row.provider}
              </td>
              <td className="px-3 py-3">{row.ends}</td>
              <td className="px-3 py-3 text-right">{row.cost}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="sr-only" aria-live="polite">
        {sortAnnouncement(sort, labels)}
      </p>
    </Card>
  );
}

function isPlainRowClick(event: React.MouseEvent<HTMLElement>): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  if ((event.target as HTMLElement).closest("a, button")) return false;
  return !window.getSelection()?.toString();
}

/**
 * The Ends column: the end date said once. When the headline Due entry is
 * the end date itself and its label carries the date ("Expires 5 Jan"), the
 * badge alone says it. Otherwise ("Expired 4 days ago", a notice deadline)
 * the end date shows above the badge; a
 * Cancelled Contract shows its date beside the Cancelled pill.
 */
export function EndsCell({
  entry,
  endField,
  endDate,
  dateFormat,
  cancelled,
  empty = "No end date",
}: {
  entry: DueEntry | null;
  endField: DueEntry["field"];
  endDate: Date | null;
  dateFormat?: string;
  cancelled?: boolean;
  empty?: string;
}) {
  const dateText = endDate ? formatDate(endDate, dateFormat) : null;
  if (entry && !cancelled && badgeStatesEndDate(entry, endField)) return <ExpiryBadge entry={entry} />;
  if (!dateText) return <ExpiryBadge entry={null} cancelled={cancelled} empty={empty} />;
  if (!entry && !cancelled) return <span className="whitespace-nowrap">{dateText}</span>;
  return (
    <div className="flex flex-col items-start gap-1">
      <span className="whitespace-nowrap">{dateText}</span>
      <ExpiryBadge entry={entry} cancelled={cancelled} />
    </div>
  );
}
