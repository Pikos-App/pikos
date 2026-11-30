// Two ways in. A plain query is one FTS5 search with bm25() weighting: title
// matches rank first, content matches show a snippet below, and the frontend
// handles highlighting. A query carrying operators (`tag:`, `folder:`, `is:`,
// `priority:`, `due:`) is a structured `listPages` filter instead — see
// runFilteredSearch for how free text still reaches FTS5 on that path.

import type {
  Folder,
  PageSummary,
  ParsedSearchQuery,
  SearchResponse,
  SearchResult,
  StorageAdapter,
} from "@pikos/core";
import {
  buildSearchFilter,
  ftsTokens,
  isDone,
  parseSearchQuery,
  PRIORITY_LABELS,
  viewerStart,
} from "@pikos/core";
import { Command, FileText, Search } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { EmptyState } from "@/shared/components/EmptyState";
import {
  FLOATING_PANEL_CLASS,
  FLOATING_PANEL_OVERLAY_CLASS,
} from "@/shared/components/floatingPanel";
import { usePages } from "@/shared/context/PagesContext";
import { useUI } from "@/shared/context/UIContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { formatCombo } from "@/shared/keyboard/formatCombo";
import type { Binding } from "@/shared/keyboard/registry";
import { Keyboard } from "@/shared/keyboard/registry";
import { useKeyboardShortcut } from "@/shared/keyboard/useKeyboard";
import { lastOpened, opensVersion, subscribeToOpens } from "@/shared/lib/recentOpens";
import { createLogger } from "@/shared/logger";
import { flushPendingWrites } from "@/shared/pendingWrites";
import { useHeldPages } from "@/shared/viewCache/useHeldPages";

import { type CommandMatch, matchCommand } from "../commandMatch";
import { highlightText } from "../highlightText";
import { narrowingChips } from "../narrowingChips";
import { SearchResultMenu } from "./SearchResultMenu";

const log = createLogger("SearchPalette");

const MIN_QUERY_LENGTH = 2;

const COMMAND_PREFIX = ">";
// The trailing space is functional: it leaves the caret past the prefix so the
// first keystroke filters commands instead of sitting flush against ">".
const COMMAND_PREFILL = `${COMMAND_PREFIX} `;

type SearchPagesFn = (query: string, includeCompleted?: boolean) => Promise<SearchResponse>;

function markMatched(label: string, indices: number[]): React.ReactNode {
  const matched = new Set(indices);
  return [...label].map((ch, i) =>
    matched.has(i) ? (
      <mark className="bg-transparent font-medium text-action" key={i}>
        {ch}
      </mark>
    ) : (
      ch
    )
  );
}

function formatShortDate(iso: string): string {
  const datePart = iso.split("T")[0];
  if (!datePart) return iso;
  const [y, m, d] = datePart.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function buildMetadataSummary(item: SearchResult): string {
  const parts: string[] = [];

  if (item.scheduledDate) {
    parts.push(formatShortDate(item.scheduledDate));
  }
  // Tested against the value, not its label: PRIORITY_LABELS[0] is "None", which is truthy.
  if (item.priority !== 0) {
    parts.push(PRIORITY_LABELS[item.priority]);
  }
  if (item.tags.length > 0) {
    parts.push(item.tags.map((t) => `#${t}`).join(" "));
  }

  if (parts.length > 0) return parts.join(" \u00B7 ");

  if (item.subtitle) return item.subtitle;

  if (item.contentPreview) return item.contentPreview;

  return "";
}

function summaryToResult(page: PageSummary): SearchResult {
  return {
    contentPreview: "",
    excerpt: "",
    folderId: page.folderId,
    id: page.id,
    isRecurring: page.isRecurring,
    matchSource: "title" as const,
    priority: page.priority,
    scheduledDate: viewerStart(page),
    scheduledEnd: page.scheduledEnd ?? null,
    scheduleLocked: page.scheduleLocked,
    status: page.status,
    subtitle: page.subtitle ?? null,
    tags: page.tags,
    title: page.title,
  };
}

/**
 * The operator path. `listPages` applies the structured filter; free text still
 * goes through FTS5 and the two sets are intersected, so a mixed query keeps
 * bm25 ranking and its excerpts. Residual text is deliberately not passed as
 * `PageFilter.query` — that field is an unindexed LIKE scan list_pages_impl
 * documents as test-only.
 */
async function runFilteredSearch(
  parsed: ParsedSearchQuery,
  opts: {
    folders: Folder[];
    includeCompleted: boolean;
    searchPages: SearchPagesFn;
    storage: StorageAdapter;
  }
): Promise<SearchResponse> {
  const { filter, unresolvedFolder } = buildSearchFilter(parsed, opts.folders);
  // A folder name nothing matches can't narrow to anything — returning the
  // unfiltered set would quietly answer a different question.
  if (unresolvedFolder !== null)
    return { completedCount: 0, completedCountCapped: false, results: [] };

  const summaries = await opts.storage.listPages(filter);

  let rows: SearchResult[];
  if (parsed.text.length >= MIN_QUERY_LENGTH) {
    const allowed = new Set(summaries.map((p) => p.id));
    const { results } = await opts.searchPages(parsed.text, true);
    rows = results.filter((r) => allowed.has(r.id));
  } else {
    const needle = parsed.text.toLowerCase();
    rows = summaries
      .filter((p) => needle === "" || p.title.toLowerCase().includes(needle))
      .map(summaryToResult);
  }

  return {
    completedCount: rows.filter(isDone).length,
    completedCountCapped: false,
    results: opts.includeCompleted ? rows : rows.filter((r) => !isDone(r)),
  };
}

/** A keystroke this soon after the last is part of a burst: the search waits for the burst to end
 *  rather than run for every key. A keystroke after a pause searches at once. */
const SEARCH_BURST_MS = 150;

const RECENT_LIMIT = 10;

/** A result row is a list row's tile: rounded, inset from the panel's edge, tinted when selected. */
const RESULT_ROW_CLASS =
  "flex w-full gap-2.5 rounded-lg px-[calc(10px*var(--ui-text-scale,1))] py-[calc(8px*var(--ui-text-scale,1))] text-left text-sm transition-[background-color] duration-[120ms] ease-out";

export function SearchPalette() {
  const { activePageId, dialogPrefill, openDialog, openPage, setOpenDialog } = useUI();
  const { folders, searchPages, tags } = usePages();
  const { storage } = useWorkspace();

  const isOpen = openDialog === "search";
  const inputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [completedCount, setCompletedCount] = useState(0);
  const [completedCountCapped, setCompletedCountCapped] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [mouseActive, setMouseActive] = useState(false);
  const [mouseMoved, setMouseMoved] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  const [prevIsOpen, setPrevIsOpen] = useState(isOpen);
  const [prevResults, setPrevResults] = useState(results);
  if (isOpen !== prevIsOpen || results !== prevResults) {
    setPrevIsOpen(isOpen);
    setPrevResults(results);
    setMouseMoved(false);
    setMouseActive(false);
    if (isOpen && !prevIsOpen && dialogPrefill !== null) {
      setQuery(dialogPrefill);
    }
  }

  const isCommandMode = query.startsWith(COMMAND_PREFIX);
  const commandFilter = query.slice(COMMAND_PREFIX.length).trim().toLowerCase();

  const [commands, setCommands] = useState<Binding[]>([]);
  const [prevCommandMode, setPrevCommandMode] = useState(isCommandMode);
  if (isCommandMode !== prevCommandMode) {
    setPrevCommandMode(isCommandMode);
    // Snapshot on entry. The registry is a module store, not React state, so
    // reading it every render would tie the command list to unrelated renders;
    // what's active can't change while the palette holds the keyboard anyway.
    setCommands(isCommandMode ? Keyboard.listCommands() : []);
    setResults([]);
    setCompletedCount(0);
    setCompletedCountCapped(false);
  }

  const commandItems = isCommandMode
    ? commands
        .flatMap((binding) => {
          const match = matchCommand(binding.label ?? "", commandFilter);
          return match ? [{ binding, match }] : [];
        })
        .sort(
          (a, b) =>
            a.match.rank - b.match.rank ||
            Number(a.binding.destructive ?? false) - Number(b.binding.destructive ?? false)
        )
    : [];

  // Both open this palette, so both are inert once it is open. Guarded here, not by a `when` gate:
  // `listCommands` is snapshotted during the render that opens the palette, before the registry
  // refreshes each `when` in a layout effect, so the snapshot would keep the stale answer.
  useKeyboardShortcut(
    "Mod+K",
    () => {
      if (!isOpen) setOpenDialog("search");
    },
    { allowInInputs: true, group: "Navigation", inPalette: false, label: "Search pages" }
  );

  useKeyboardShortcut(
    "Mod+Shift+K",
    () => {
      if (!isOpen) setOpenDialog("search", COMMAND_PREFILL);
    },
    { allowInInputs: true, group: "Navigation", inPalette: false, label: "Run a command" }
  );

  const lastInputAtRef = useRef(Number.NEGATIVE_INFINITY);
  const searchRequestRef = useRef(0);

  useEffect(() => {
    const q = query.trim();
    if (q.startsWith(COMMAND_PREFIX)) return;
    const parsedQuery = parseSearchQuery(q);
    if (!parsedQuery.hasOperators && q.length < MIN_QUERY_LENGTH) return;
    if (parsedQuery.hasOperators && !storage) return;

    const now = performance.now();
    const inBurst = now - lastInputAtRef.current < SEARCH_BURST_MS;
    lastInputAtRef.current = now;
    // Searches run as keys land, so an older one can finish after a newer one.
    const request = ++searchRequestRef.current;

    function run() {
      // Words typed a moment ago are still in the editor's and the queue's
      // debounces, out of the index; write them first so they are found.
      const search = flushPendingWrites().then(() =>
        parsedQuery.hasOperators && storage
          ? runFilteredSearch(parsedQuery, {
              folders,
              // `is:done` asks for completed pages outright — honour it whatever
              // the toggle says, and let the toggle report that below.
              includeCompleted: showCompleted || parsedQuery.status === "done",
              searchPages,
              storage,
            })
          : searchPages(q, showCompleted || undefined)
      );

      search
        .then(({ completedCount: count, completedCountCapped: capped, results: res }) => {
          if (request !== searchRequestRef.current) return;
          setResults(res);
          setCompletedCount(count);
          setCompletedCountCapped(capped);
        })
        .catch((err: unknown) => {
          // FTS5 syntax errors echo the user's query, which formatError leaves
          // out of a StorageError; never log the query text itself.
          log.error("search failed", err);
        });
    }

    if (!inBurst) {
      run();
      return;
    }
    const timer = setTimeout(run, SEARCH_BURST_MS);
    return () => clearTimeout(timer);
  }, [query, showCompleted, searchPages, folders, storage]);

  const opens = useSyncExternalStore(subscribeToOpens, opensVersion);
  // Only what's been shown is held, so the database names the recent pages; the held ones stay
  // in, for an open whose write hasn't landed yet.
  const [recentRows, setRecentRows] = useState<PageSummary[]>([]);
  useEffect(() => {
    if (!storage || !isOpen) return;
    let cancelled = false;
    storage
      .listRecentPages(activePageId, RECENT_LIMIT)
      .then((rows) => {
        if (!cancelled) setRecentRows(rows);
      })
      .catch((e: unknown) => {
        // The palette still lists the recent pages held in memory.
        log.warn("listing recent pages failed", e);
      });
    return () => {
      cancelled = true;
    };
  }, [storage, isOpen, activePageId, opens]);
  const held = useHeldPages(isOpen);
  function recentPool(): PageSummary[] {
    if (!held) return recentRows;
    const recentIds = new Set(recentRows.map((r) => r.id));
    return [...recentRows, ...held.filter((p) => !recentIds.has(p.id))];
  }
  // Only while open: this walks every page, and the palette renders on every page switch.
  const recentItems: SearchResult[] =
    !isOpen || query.trim()
      ? []
      : recentPool()
          .filter((p) => lastOpened(p) !== null && p.id !== activePageId)
          .sort((a, b) => (lastOpened(b) ?? "").localeCompare(lastOpened(a) ?? ""))
          .slice(0, RECENT_LIMIT)
          .map(summaryToResult);

  const pageItems = query.trim() ? results : recentItems;
  const displayCount = isCommandMode ? commandItems.length : pageItems.length;
  const clampedIdx = Math.min(selectedIdx, Math.max(0, displayCount - 1));

  const trimmedQuery = query.trim();
  const parsed = parseSearchQuery(trimmedQuery);
  // On the operator path only the residual text reached the index, so only it is highlighted.
  const searchedText = parsed.hasOperators ? parsed.text : trimmedQuery;
  const queryWords = ftsTokens(searchedText);

  function narrowTo(operator: string) {
    setQuery(`${operator} `);
    setSelectedIdx(0);
    inputRef.current?.focus();
  }

  function handleSelect(id: string) {
    openPage(id);
    resetAndClose();
  }

  function runCommand(binding: Binding) {
    resetAndClose();
    // Close first: the handler acts on the surface underneath, and several of
    // them open a dialog of their own that would otherwise race this one for focus.
    binding.handler(new KeyboardEvent("keydown"));
  }

  function resetAndClose() {
    setOpenDialog(null);
    setQuery("");
    setResults([]);
    setCompletedCount(0);
    setSelectedIdx(0);
    setShowCompleted(false);
  }

  function getDisplayIndex(item: SearchResult): number {
    return pageItems.indexOf(item);
  }

  function scrollToIdx(idx: number) {
    requestAnimationFrame(() => {
      itemRefs.current.get(idx)?.scrollIntoView({ block: "nearest" });
    });
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setMouseMoved(false);
      setMouseActive(false);
      setSelectedIdx((i) => {
        const next = Math.min(i + 1, displayCount - 1);
        scrollToIdx(next);
        return next;
      });
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setMouseMoved(false);
      setMouseActive(false);
      setSelectedIdx((i) => {
        const next = Math.max(i - 1, 0);
        scrollToIdx(next);
        return next;
      });
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (isCommandMode) {
        const command = commandItems[clampedIdx];
        if (command) runCommand(command.binding);
        return;
      }
      const item = pageItems[clampedIdx];
      if (item) handleSelect(item.id);
    }
  }

  function handleOpenChange(next: boolean) {
    if (!next) resetAndClose();
  }

  function renderItem(item: SearchResult) {
    const idx = getDisplayIndex(item);
    const highlightTitle = item.matchSource === "title" || item.matchSource === "both";
    const hasContentExcerpt =
      item.excerpt && (item.matchSource === "content" || item.matchSource === "both");

    let secondLine: React.ReactNode = null;
    if (item.matchSource === "subtitle" && item.subtitle) {
      secondLine = highlightText(item.subtitle, queryWords, searchedText);
    } else if (hasContentExcerpt) {
      secondLine = highlightText(item.excerpt, queryWords, searchedText);
    } else if (trimmedQuery) {
      const summary = buildMetadataSummary(item);
      if (summary) secondLine = summary;
    }

    return (
      <SearchResultMenu key={item.id} onMoved={resetAndClose} pageId={item.id}>
        <button
          className={cn(
            RESULT_ROW_CLASS,
            "items-start",
            idx === clampedIdx
              ? "bg-surface-row-selected text-foreground"
              : mouseActive && "hover:bg-surface-hover"
          )}
          onClick={() => handleSelect(item.id)}
          onMouseEnter={() => {
            if (mouseMoved) {
              setMouseActive(true);
              setSelectedIdx(idx);
            }
          }}
          ref={(el) => {
            if (el) itemRefs.current.set(idx, el);
            else itemRefs.current.delete(idx);
          }}
        >
          <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
          <div className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 truncate">
              <span className="truncate">
                {highlightTitle
                  ? // Stryker disable next-line StringLiteral: an untitled page never matches on its title
                    highlightText(item.title || "Untitled", queryWords, searchedText)
                  : item.title || "Untitled"}
              </span>
              {isDone(item) && (
                <span className="ml-auto shrink-0 text-3xs text-subtle">Completed</span>
              )}
            </span>
            {secondLine != null && (
              <span className="mt-0.5 block truncate text-xs text-subtle">{secondLine}</span>
            )}
          </div>
        </button>
      </SearchResultMenu>
    );
  }

  function renderCommand(
    { binding, match }: { binding: Binding; match: CommandMatch },
    idx: number
  ) {
    return (
      <button
        className={cn(
          RESULT_ROW_CLASS,
          "items-center",
          idx === clampedIdx
            ? "bg-surface-row-selected text-foreground"
            : mouseActive && "hover:bg-surface-hover"
        )}
        key={binding.id}
        onClick={() => runCommand(binding)}
        onMouseEnter={() => {
          if (mouseMoved) {
            setMouseActive(true);
            setSelectedIdx(idx);
          }
        }}
        ref={(el) => {
          if (el) itemRefs.current.set(idx, el);
          else itemRefs.current.delete(idx);
        }}
      >
        <Command className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
        <span className="min-w-0 flex-1 truncate">
          {markMatched(binding.label ?? "", match.indices)}
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {formatCombo(binding.combo).map((token, i) => (
            <kbd
              className="rounded border border-border bg-muted px-1 py-0.5 font-mono text-3xs leading-none text-muted-foreground"
              key={i}
            >
              {token}
            </kbd>
          ))}
        </span>
      </button>
    );
  }

  const showEmpty = trimmedQuery && results.length === 0 && completedCount === 0;

  return (
    <Dialog onOpenChange={handleOpenChange} open={isOpen}>
      <DialogContent
        aria-label="Search pages"
        className={FLOATING_PANEL_CLASS}
        data-command-palette=""
        // Radix's focus scope selects an input's contents when it autofocuses,
        // which makes the first keystroke replace a prefill rather than extend
        // it. Focus it here instead, caret collapsed to the end.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          const input = inputRef.current;
          if (!input) return;
          input.focus();
          input.setSelectionRange(input.value.length, input.value.length);
        }}
        overlayClassName={FLOATING_PANEL_OVERLAY_CLASS}
        showCloseButton={false}
      >
        {/* Radix Dialog requires a title and description for screen readers; sr-only hides both. */}
        <DialogTitle className="sr-only">Search pages</DialogTitle>
        <DialogDescription className="sr-only">
          Search across all pages and folders, or start with &gt; to run a command. Use arrow keys
          to navigate results, Enter to open.
        </DialogDescription>
        <div className="flex items-center gap-3 border-b border-border-hairline px-5 py-3.5">
          <Search className="h-5 w-5 shrink-0 text-muted-foreground/50" />
          <input
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            className="flex-1 bg-transparent text-2xl text-foreground outline-none placeholder:text-subtle"
            onChange={(e) => {
              const val = e.target.value;
              setQuery(val);
              setSelectedIdx(0);
              if (!val.trim()) {
                setResults([]);
                setCompletedCount(0);
              }
            }}
            onKeyDown={handleKeyDown}
            placeholder="Search pages, or > for commands…"
            ref={inputRef}
            spellCheck={false}
            value={query}
          />
        </div>

        <div
          className="flex max-h-[340px] flex-col gap-0.5 overflow-y-auto p-2"
          onMouseMove={() => {
            if (!mouseMoved) setMouseMoved(true);
          }}
        >
          {isCommandMode ? (
            <>
              {commandItems.map(renderCommand)}

              {commandItems.length === 0 && <EmptyState compact message="No matching commands" />}
            </>
          ) : (
            <>
              {!trimmedQuery && (
                <div aria-label="Narrow to" className="px-2.5 pt-1 pb-2" role="group">
                  <p className="pb-1.5 text-3xs font-medium text-subtle">Narrow to</p>
                  <div className="flex flex-wrap gap-1.5">
                    {narrowingChips(folders, tags).map((chip) => (
                      <button
                        className="inline-flex max-w-[160px] items-center gap-1.5 rounded-full border border-border/60 px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        key={chip.operator}
                        onClick={() => narrowTo(chip.operator)}
                        type="button"
                      >
                        {chip.color !== undefined && (
                          <span
                            aria-hidden="true"
                            className="color-dot h-2 w-2 shrink-0 rounded-full"
                            style={{
                              backgroundColor: chip.color ?? "hsl(var(--muted-foreground) / 0.4)",
                            }}
                          />
                        )}
                        <span className="truncate">{chip.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {!trimmedQuery && recentItems.length > 0 && recentItems.map(renderItem)}

              {trimmedQuery && results.length > 0 && results.map(renderItem)}

              {showEmpty && <EmptyState compact message="No pages found" />}

              {/* `is:done` already asked for completed pages, so the toggle reports that state instead of offering to fight it. */}
              {trimmedQuery &&
                completedCount > 0 &&
                (parsed.status === "done" ? (
                  <p className="px-2.5 py-1.5 text-xs text-subtle">Showing completed: is:done</p>
                ) : (
                  <button
                    className="w-full px-2.5 py-1.5 text-left text-xs text-subtle transition-colors hover:text-muted-foreground"
                    onClick={() => setShowCompleted((v) => !v)}
                    type="button"
                  >
                    {`${showCompleted ? "Hide" : "Show"} completed (${completedCount}${completedCountCapped ? "+" : ""})`}
                  </button>
                ))}

              {!trimmedQuery && recentItems.length === 0 && (
                <EmptyState compact message="No recent pages" />
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
