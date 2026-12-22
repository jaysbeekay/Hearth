"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, X, Loader2 } from "lucide-react";
import type { SearchResult } from "@/app/api/search/route";
import { toggleListFilter, writeListFilters, type ToggleableFilter } from "@/lib/recordFilters";
import { overlayClass, chipClass, buttonClass } from "@/lib/ui";
import { formatRecentParam, readRecentRecords } from "@/lib/recentRecords";

const OPEN_EVENT = "hearth:open-search";

// #205/#395 — memory-fragment filters, sent with the same URL parameters as
// the list pages (src/lib/recordFilters.ts). Single-select: picking one
// clears any other, since they express mutually-relevant "what am I looking
// for" states rather than a combinable checklist. #366 — three plain ones;
// No document and Missing key details stay on the list pages' filter rows.
const SEARCH_FILTERS: { value: ToggleableFilter; label: string }[] = [
  { value: "dueSoon", label: "Due soon" },
  { value: "review", label: "Needs review" },
  { value: "important", label: "Important" },
];

interface Suggestions {
  recent: SearchResult[];
  attention: SearchResult[];
}

export function openGlobalSearch() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

export function GlobalSearch() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ToggleableFilter | null>(null);
  const [groups, setGroups] = useState<Record<string, SearchResult[]>>({});
  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  // #520 review — bumped on every open, so Cmd/Ctrl-K while Search is
  // already open refetches the suggestions it just cleared.
  const [openCount, setOpenCount] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const filterButtonRefs = useRef<(HTMLButtonElement | null)[]>([]);

  function closeSearch() {
    setOpen(false);
    previouslyFocusedRef.current?.focus();
  }

  function selectResult(result: SearchResult) {
    closeSearch();
    router.push(result.href);
  }

  useEffect(() => {
    const openSearch = () => {
      previouslyFocusedRef.current = document.activeElement as HTMLElement | null;
      setQuery("");
      setFilter(null);
      setGroups({});
      setSuggestions(null);
      setActiveIndex(-1);
      setOpenCount((n) => n + 1);
      setOpen(true);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openSearch();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_EVENT, openSearch);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_EVENT, openSearch);
    };
  }, []);

  useEffect(() => {
    if (open) {
      // Focus after the overlay has mounted.
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // #618 — an Escape a toast already handled is not for search.
      if (e.key === "Escape" && !e.defaultPrevented) {
        setOpen(false);
        previouslyFocusedRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const textOk = query.trim().length >= 2;

  // #366 — before anything is typed: Recently viewed and Needs attention.
  useEffect(() => {
    if (!open) return;
    const params = new URLSearchParams();
    const recent = readRecentRecords();
    if (recent.length > 0) params.set("recent", formatRecentParam(recent));
    let cancelled = false;
    fetch(`/api/search/suggestions?${params.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Partial<Suggestions> | null) => {
        if (!cancelled && data) setSuggestions({ recent: data.recent ?? [], attention: data.attention ?? [] });
      })
      .catch(() => {
        // Offline or signed out: Search just opens empty.
      });
    return () => {
      cancelled = true;
    };
  }, [open, openCount]);

  useEffect(() => {
    if (!open || (!textOk && !filter)) {
      return;
    }
    const timeout = setTimeout(() => {
      setLoading(true);
      const params = new URLSearchParams();
      if (textOk) params.set("q", query.trim());
      if (filter) writeListFilters(params, toggleListFilter({}, filter));
      fetch(`/api/search?${params.toString()}`)
        .then((res) => res.json())
        .then((data) => {
          setGroups(data.groups ?? {});
          setActiveIndex(-1);
        })
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(timeout);
  }, [query, filter, open, textOk]);

  if (!open) return null;

  const searching = textOk || filter !== null;
  const suggestionEntries: [string, SearchResult[]][] = [
    ["Recently viewed", suggestions?.recent ?? []],
    ["Needs attention", suggestions?.attention ?? []],
  ];
  // #520 review — suggestions are only for an empty box; a one-character
  // query shows the "type at least 2 characters" hint instead.
  const groupEntries = searching
    ? Object.entries(groups)
    : query.trim() === ""
      ? suggestionEntries.filter(([, results]) => results.length > 0)
      : [];
  const flatResults = groupEntries.flatMap(([, results]) => results);
  const hasResults = flatResults.length > 0;
  const showEmpty = !loading && (textOk || filter) && !hasResults;
  let flatIndex = -1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 overlay-inset pt-[max(15vh,env(safe-area-inset-top))]"
      onClick={closeSearch}
    >
      <div
        role="dialog"
        aria-label="Search"
        aria-modal="true"
        className={overlayClass("w-full max-w-lg overflow-hidden")}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Search size={20} className="shrink-0 text-muted" />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded={hasResults}
            aria-controls="global-search-listbox"
            aria-activedescendant={activeIndex >= 0 ? `global-search-option-${activeIndex}` : undefined}
            value={query}
            onChange={(e) => {
              // #520 review — the list may switch (suggestions to results),
              // so a highlighted row from the old list mustn't carry over.
              setActiveIndex(-1);
              setQuery(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                if (flatResults.length > 0) {
                  setActiveIndex((i) => (i + 1) % flatResults.length);
                }
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (flatResults.length > 0) {
                  setActiveIndex((i) => (i - 1 + flatResults.length) % flatResults.length);
                }
              } else if (e.key === "Enter") {
                if (activeIndex >= 0 && flatResults[activeIndex]) {
                  e.preventDefault();
                  selectResult(flatResults[activeIndex]);
                }
              } else if (e.key === "Escape") {
                closeSearch();
              } else if (e.key === "Tab") {
                // Trap focus inside the dialog: input -> filter chips ->
                // close button, wrapping (#300 — chips used to be skipped
                // entirely since this jumped straight to the close button).
                e.preventDefault();
                if (e.shiftKey) {
                  closeButtonRef.current?.focus();
                } else {
                  (filterButtonRefs.current[0] ?? closeButtonRef.current)?.focus();
                }
              }
            }}
            placeholder="Search contracts, warranties, documents…"
            className="w-full bg-transparent text-sm outline-none placeholder:text-muted"
          />
          <button
            ref={closeButtonRef}
            type="button"
            onClick={closeSearch}
            onKeyDown={(e) => {
              if (e.key === "Tab") {
                e.preventDefault();
                if (e.shiftKey) {
                  const lastFilterButton = filterButtonRefs.current[filterButtonRefs.current.length - 1];
                  (lastFilterButton ?? inputRef.current)?.focus();
                } else {
                  inputRef.current?.focus();
                }
              }
            }}
            aria-label="Close search"
            className={buttonClass("quiet", { icon: true }, "shrink-0 text-muted")}
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 border-b border-border px-3 py-2">
          {SEARCH_FILTERS.map((f, i) => (
            <button
              key={f.value}
              ref={(el) => {
                filterButtonRefs.current[i] = el;
              }}
              type="button"
              aria-pressed={filter === f.value}
              onClick={() => {
                setActiveIndex(-1);
                setFilter((current) => (current === f.value ? null : f.value));
              }}
              onKeyDown={(e) => {
                if (e.key !== "Tab") return;
                if (e.shiftKey && i === 0) {
                  e.preventDefault();
                  inputRef.current?.focus();
                } else if (!e.shiftKey && i === SEARCH_FILTERS.length - 1) {
                  e.preventDefault();
                  closeButtonRef.current?.focus();
                }
              }}
              className={chipClass(filter === f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>

        {/* #306 — a polite live region announcing result outcomes, decoupled
            from the visible copy below so a screen reader hears every
            update (loading/empty text alone wouldn't re-announce on a
            result-count change with the same wording). */}
        <p role="status" aria-live="polite" className="sr-only">
          {loading
            ? "Searching…"
            : showEmpty
              ? "No results"
              : hasResults && searching
                ? `${flatResults.length} result${flatResults.length === 1 ? "" : "s"} in ${groupEntries.length} group${groupEntries.length === 1 ? "" : "s"}`
                : ""}
        </p>

        <div id="global-search-listbox" role="listbox" className="max-h-[60vh] overflow-y-auto p-2">
          {!searching && groupEntries.length === 0 && (
            <p className="px-3 py-6 text-center text-sm text-muted">
              Type at least 2 characters, or pick a filter, to search.
            </p>
          )}
          {loading && (
            <p className="flex items-center justify-center gap-2 px-3 py-6 text-center text-sm text-muted">
              <Loader2 size={16} className="animate-spin" aria-hidden /> Searching…
            </p>
          )}
          {showEmpty && (
            <p className="px-3 py-6 text-center text-sm text-muted">
              No results for &quot;{query.trim()}&quot;.
            </p>
          )}
          {groupEntries.map(([group, results]) => (
            <div key={group} role="group" aria-label={group} className="mb-2">
              <p className="px-3 py-1.5 text-xs font-medium text-muted">
                {group}
              </p>
              {results.map((r) => {
                flatIndex++;
                const isActive = flatIndex === activeIndex;
                return (
                  <button
                    key={`${group}-${r.id}`}
                    id={`global-search-option-${flatIndex}`}
                    role="option"
                    aria-selected={isActive}
                    tabIndex={-1}
                    type="button"
                    onClick={() => selectResult(r)}
                    onMouseEnter={() => setActiveIndex(flatIndex)}
                    className={`flex w-full flex-col items-start rounded-lg px-3 py-2 text-left ${
                      isActive ? "bg-hover" : "hover:bg-hover"
                    }`}
                  >
                    <span className="truncate text-sm font-medium">{r.title}</span>
                    {r.subtitle && <span className="truncate text-xs text-muted">{r.subtitle}</span>}
                    {r.matchedInDocument && (
                      <span className="text-xs italic text-muted">Matched inside an attached document</span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
