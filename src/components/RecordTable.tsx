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

// #952 — Contracts and Warranties at desktop widths: one row per record with
// aligned Name, Provider, Ends and Cost columns that sort. The lists keep
// their cards below md, where this table is hidden (like DocumentsExplorer).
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
    <Card padding="none" className="hidden overflow-x-auto md:block">
      <table className="w-full text-sm">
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
                  className={cn("px-4 py-2 font-medium", RIGHT[column] && "text-right")}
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
              // The title is the row's link for the keyboard; a click anywhere
              // else on the row opens it too.
              onClick={(event) => {
                if ((event.target as HTMLElement).closest("a, button")) return;
                router.push(row.href);
              }}
              className="cursor-pointer border-b border-border align-top last:border-0 hover:bg-accent/5"
            >
              <td className="max-w-xs px-4 py-3">
                <Link href={row.href} className="block truncate font-medium hover:underline" title={row.title}>
                  {row.title}
                </Link>
                {row.details && <p className="mt-0.5 truncate text-xs text-muted">{row.details}</p>}
              </td>
              <td className="max-w-[12rem] truncate px-4 py-3 text-muted">{row.provider}</td>
              <td className="px-4 py-3">{row.ends}</td>
              <td className="whitespace-nowrap px-4 py-3 text-right">{row.cost}</td>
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

/**
 * The Ends column: the end date said once. When the headline Due entry is
 * the end date itself, its badge says the date ("Expires 5 Jan"); when it is
 * another date (a notice deadline), the end date shows above it; a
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
  if (entry?.field === endField && !cancelled) return <ExpiryBadge entry={entry} />;
  if (!dateText) return <ExpiryBadge entry={null} cancelled={cancelled} empty={empty} />;
  if (!entry && !cancelled) return <span className="whitespace-nowrap">{dateText}</span>;
  return (
    <div className="flex flex-col items-start gap-1">
      <span className="whitespace-nowrap">{dateText}</span>
      <ExpiryBadge entry={entry} cancelled={cancelled} />
    </div>
  );
}
