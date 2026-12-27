// Two ways in. A plain query is one FTS5 search with bm25() weighting: title
// matches rank first, content matches show a snippet below, and the frontend
// handles highlighting. A query carrying operators (`tag:`, `folder:`, `is:`,
// `priority:`, `due:`) is a structured `listPages` filter instead — see
// runFilteredSearch for how free text still reaches FTS5 on that path.

import type {
  Folder,
  PageStatus,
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
  isOpen as isPageOpen,
  parseSearchQuery,
  PRIORITY_LABELS,
  viewerStart,
} from "@pikos/core";
import { FileText, Search } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  FLOATING_PANEL_CLASS,
  FLOATING_PANEL_OVERLAY_CLASS,
  MENU_EMPTY_CLASS,
  MENU_ITEM_CLASS,
  MENU_ITEM_DETAIL_CLASS,
  MENU_ITEM_HIGHLIGHT_CLASS,
  MENU_ITEM_TWO_LINE_CLASS,
  MENU_SCROLL_CLASS,
} from "@/shared/components/floatingPanel";
import { Keycap } from "@/shared/components/Keycap";
import { usePages } from "@/shared/context/PagesContext";
import { useUI } from "@/shared/context/UIContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import type { Binding } from "@/shared/keyboard/registry";
import { Keyboard } from "@/shared/keyboard/registry";
import { useKeyboardShortcut } from "@/shared/keyboard/useKeyboard";
import { lastOpened, opensVersion, subscribeToOpens } from "@/shared/lib/recentOpens";
import { createLogger } from "@/shared/logger";
import { flushPendingWrites } from "@/shared/pendingWrites";
import { recordWaitOncePainted } from "@/shared/timings";
import { markHiddenContent } from "@/shared/utils/markHiddenContent";
import { useHeldPages } from "@/shared/viewCache/useHeldPages";

import { type CommandMatch, matchCommand } from "../commandMatch";
import { highlightText } from "../highlightText";
import { SearchResultMenu } from "./SearchResultMenu";

const log = createLogger("SearchPalette");

const MIN_QUERY_LENGTH = 2;

/** Centred, under the palette's wide input. */
const PALETTE_EMPTY_CLASS = cn(MENU_EMPTY_CLASS, "justify-center");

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

/** `is:done` and `is:skipped` ask for closed pages by name, so they show without the toggle. */
function asksForClosed(status: PageStatus | null): boolean {
  return status === "done" || status === "skipped";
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
    completedCount: rows.filter((r) => !isPageOpen(r)).length,
    completedCountCapped: false,
    results: opts.includeCompleted ? rows : rows.filter(isPageOpen),
  };
}

/** A keystroke this soon after the last is part of a burst: the search waits for the burst to end
 *  rather than run for every key. A keystroke after a pause searches at once. */
const SEARCH_BURST_MS = 150;

const RECENT_LIMIT = 10;

/** On the grey highlight the action teal falls under 4.5:1 in light, so a match there is a step
 *  deeper. */
const HIGHLIGHTED_ROW_CLASS = cn(
  MENU_ITEM_HIGHLIGHT_CLASS,
  "[&_mark]:text-primary-700 dark:[&_mark]:text-action"
);

export function SearchPalette() {
  const { activePageId, dialogPrefill, openDialog, openPage, setOpenDialog } = useUI();
  const { folders, searchPages } = usePages();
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
    { allowInInputs: true, group: "Panels and app", inPalette: false, label: "Run a command" }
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
      const asked = performance.now();
      // Words typed a moment ago are still in the editor's and the queue's
      // debounces, out of the index; write them first so they are found.
      const search = flushPendingWrites().then(() =>
        parsedQuery.hasOperators && storage
          ? runFilteredSearch(parsedQuery, {
              folders,
              // `is:done` asks for completed pages outright — honour it whatever
              // the toggle says, and let the toggle report that below.
              includeCompleted: showCompleted || asksForClosed(parsedQuery.status),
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
          recordWaitOncePainted("search", asked);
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
  /** The opened page's Find bar takes focus, so closing must not hand it back: Find closes when
   *  focus leaves it, and a slow close would land after Find opened. */
  const findTakesFocusRef = useRef(false);
  const queryWords = ftsTokens(searchedText);

  /** A page found by its body opens with Find holding the words; one found by its title opens as
   *  it would from the list. */
  function handleSelect(item: SearchResult) {
    const isBodyMatch = item.matchSource === "content" || item.matchSource === "both";
    const opensFind = isBodyMatch && searchedText !== "";
    findTakesFocusRef.current = opensFind;
    openPage(item.id, opensFind ? { findWords: searchedText } : undefined);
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
      if (item) handleSelect(item);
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
            MENU_ITEM_CLASS,
            secondLine != null && MENU_ITEM_TWO_LINE_CLASS,
            idx === clampedIdx ? HIGHLIGHTED_ROW_CLASS : mouseActive && "hover:bg-accent"
          )}
          onClick={() => handleSelect(item)}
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
          <FileText />
          <div className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 truncate">
              <span className="truncate">
                {highlightTitle
                  ? // Stryker disable next-line StringLiteral: an untitled page never matches on its title
                    highlightText(item.title || "Untitled", queryWords, searchedText)
                  : item.title || "Untitled"}
              </span>
              {!isPageOpen(item) && (
                <span className="ml-auto shrink-0 text-3xs text-subtle">
                  {isDone(item) ? "Completed" : "Skipped"}
                </span>
              )}
            </span>
            {secondLine != null && <span className={MENU_ITEM_DETAIL_CLASS}>{secondLine}</span>}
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
          MENU_ITEM_CLASS,
          idx === clampedIdx ? HIGHLIGHTED_ROW_CLASS : mouseActive && "hover:bg-accent"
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
        <span className="min-w-0 flex-1 truncate">
          {markMatched(binding.label ?? "", match.indices)}
        </span>
        <Keycap combo={binding.combo} tone="plain" />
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
        onCloseAutoFocus={(e) => {
          if (!findTakesFocusRef.current) return;
          findTakesFocusRef.current = false;
          e.preventDefault();
        }}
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
      >
        {/* Radix Dialog requires a title and description for screen readers; sr-only hides both. */}
        <DialogTitle className="sr-only">Search pages</DialogTitle>
        <DialogDescription className="sr-only">
          Search across all pages and folders, or start with &gt; to run a command. Use arrow keys
          to navigate results, Enter to open.
        </DialogDescription>
        <div className="flex items-center gap-3 border-b border-border-hairline px-5 py-3.5">
          <Search className="size-4 shrink-0 text-muted-foreground/50" />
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
          className={cn("flex max-h-[340px] flex-col gap-0.5 p-2", MENU_SCROLL_CLASS)}
          onMouseMove={() => {
            if (!mouseMoved) setMouseMoved(true);
          }}
          ref={markHiddenContent}
        >
          {isCommandMode ? (
            <>
              {commandItems.map(renderCommand)}

              {commandItems.length === 0 && (
                <p className={PALETTE_EMPTY_CLASS}>No commands found</p>
              )}
            </>
          ) : (
            <>
              {!trimmedQuery && recentItems.length > 0 && recentItems.map(renderItem)}

              {trimmedQuery && results.length > 0 && results.map(renderItem)}

              {showEmpty && <p className={PALETTE_EMPTY_CLASS}>No pages found</p>}

              {/* `is:done` or `is:skipped` already asked for completed pages, so the toggle reports that state instead of offering to fight it. */}
              {trimmedQuery &&
                completedCount > 0 &&
                (asksForClosed(parsed.status) ? (
                  <p className="px-2.5 py-1.5 text-xs text-subtle">
                    Showing completed: is:{parsed.status}
                  </p>
                ) : (
                  <div className="px-2.5 py-1.5">
                    <Button onClick={() => setShowCompleted((v) => !v)} variant="link-quiet">
                      {showCompleted ? "Hide" : "Show"} completed{" "}
                      <span className="font-normal text-text-tertiary tabular-nums">
                        · {completedCount}
                        {completedCountCapped ? "+" : ""}
                      </span>
                    </Button>
                  </div>
                ))}

              {!trimmedQuery && recentItems.length === 0 && (
                <p className={PALETTE_EMPTY_CLASS}>No recent pages</p>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
