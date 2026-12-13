// NLP parsing previews on type (debounced 200ms) and never modifies the input; on submit the parser
// extracts the title and metadata from the full input.
//
// A thin shell plus a body that unmounts on close, so reopening resets all state via useState
// initializers with no reset effect.

import type { Page, PagePriority, ParsedInput, ParseResult } from "@pikos/core";
import {
  belongsToView,
  datesNewPageToday,
  DAY_BEFORE_MINUTES,
  folderIdForNewPage,
  fuzzyMatchFolder,
  getLocalTimezone,
  localToday,
  NLP_PRIORITY_MAP,
  parseInput,
  quickAddHighlightTokens,
  shouldOverlayPageList,
  snapScheduleToRule,
  storageErrorUserMessage,
  toStorageError,
  writableFolders,
} from "@pikos/core";
import { Bell } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type React from "react";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  FLOATING_PANEL_CLASS,
  FLOATING_PANEL_OVERLAY_CLASS,
} from "@/shared/components/floatingPanel";
import { PageMetadataChips } from "@/shared/components/PageMetadataChips";
import { propertyChipClass } from "@/shared/components/propertyChip";
import { MOD_KEY_SPOKEN } from "@/shared/constants/platform";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { usePages } from "@/shared/context/PagesContext";
import { useUI } from "@/shared/context/UIContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import type { NewPageFields } from "@/shared/context/usePageWrites";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { useCalendarDayInView } from "@/shared/hooks/useCalendarDays";
import { useLayoutMode } from "@/shared/hooks/useLayoutMode";
import { useKeyboardShortcut } from "@/shared/keyboard/useKeyboard";
import { createLogger } from "@/shared/logger";

import { useQuickAddPlaceholder } from "../hooks/useQuickAddPlaceholder";
import { QuickAddInput } from "./QuickAddInput";

const log = createLogger("QuickAddDialog");

/**
 * Plain body text to the Tiptap document a page stores, one paragraph per line: the same shape
 * `pikos_db::build_tiptap_doc` writes, so the page is indistinguishable from one the CLI wrote.
 */
function bodyToTiptap(text: string): string {
  const content = text
    .split("\n")
    .map((line) =>
      line ? { content: [{ text: line, type: "text" }], type: "paragraph" } : { type: "paragraph" }
    );
  return JSON.stringify({ content, type: "doc" });
}

function KeyHint({ keys, label }: { keys: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <kbd className="rounded border border-border-hairline-strong px-1 py-0.5 font-sans text-xs leading-none text-muted-foreground">
        {keys}
      </kbd>
      {label}
    </span>
  );
}

function firstParsed(result: ParseResult): ParsedInput | undefined {
  return result.type === "finite" ? result.inputs[0] : result.input;
}

function reminderChipLabel(minutes: number): string {
  if (minutes === DAY_BEFORE_MINUTES) return "Day before";
  if (minutes === 0) return "At the time";
  if (minutes < 60) return `${minutes} min before`;
  if (minutes % 1440 === 0) {
    const days = minutes / 1440;
    return `${days} day${days === 1 ? "" : "s"} before`;
  }
  const hours = minutes / 60;
  return `${hours} hour${hours === 1 ? "" : "s"} before`;
}

export function QuickAddDialog() {
  const { openDialog, setOpenDialog } = useUI();
  const isOpen = openDialog === "quick-add";

  // Mod+N opens the dialog from anywhere; idempotent when already open.
  useKeyboardShortcut("Mod+N", () => setOpenDialog("quick-add"), {
    allowInInputs: true,
    group: "Navigation",
    label: "New page",
  });

  function handleOpenChange(next: boolean) {
    setOpenDialog(next ? "quick-add" : null);
  }

  return (
    <Dialog onOpenChange={handleOpenChange} open={isOpen}>
      <DialogContent
        aria-label="Quick add"
        className={FLOATING_PANEL_CLASS}
        overlayClassName={FLOATING_PANEL_OVERLAY_CLASS}
        showCloseButton={false}
      >
        {/* Radix requires a title + description for screen readers; sr-only
            keeps the input-first surface visually clean. */}
        <DialogTitle className="sr-only">Quick add</DialogTitle>
        <DialogDescription className="sr-only">
          Type a title with optional date, time, tags, folder, and recurrence shortcuts. Enter
          commits, {MOD_KEY_SPOKEN}+Enter commits and stays open for the next page, Shift+Enter
          commits and opens the new page.
        </DialogDescription>
        {isOpen && <QuickAddDialogBody onClose={() => setOpenDialog(null)} />}
      </DialogContent>
    </Dialog>
  );
}

interface Added {
  /** The first page the line made, on the date it was given. */
  page: Page;
  count: number;
}

interface QuickAddDialogBodyProps {
  onClose: () => void;
}

function QuickAddDialogBody({ onClose }: QuickAddDialogBodyProps) {
  const { createPage, createRecurrence, folders, scheduleOnce, tags, updatePage } = usePages();
  const allTagNames = tags.map((t) => t.name);
  const {
    activeViewId,
    dialogPrefill,
    openPage,
    rightPanel,
    setActiveViewId,
    setFocusZen,
    setPageListDrawerOpen,
    setSidebarCollapsed,
  } = useUI();
  const { showNoticeWithAction } = useUndoDelete();
  const isPageListOverlaid = shouldOverlayPageList(useLayoutMode());
  const calendarDay = useCalendarDayInView();
  const { defaultFolderId: settingsDefaultFolder } = useAppSettings();
  // Reminder rows are raw CRUD — PagesContext doesn't carry them, so the new
  // page's leads go straight to the adapter, the same call the reminder
  // dropdown makes once the page is open.
  const { storage } = useWorkspace();

  const creatableFolders = writableFolders(folders);
  const initialFolderId = folderIdForNewPage(activeViewId, folders, settingsDefaultFolder);
  const dateActiveToday = datesNewPageToday(activeViewId);
  // Beside the calendar, Today and Upcoming date a page to the day it shows, the one being looked at.
  const viewDay = rightPanel === "calendar" ? calendarDay : localToday();

  const [inputValue, setInputValue] = useState(() => dialogPrefill ?? "");
  const [shake, setShake] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  // A refused write needs words on screen. The empty-title case explains itself
  // through the shake and the input the user is still looking at; a storage
  // failure leaves nothing to look at, so it renders rather than only announcing.
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [addedFeedback, setAddedFeedback] = useState<string | null>(null);

  // Each field has an NLP-set value and a "manually set" flag; runPreview updates only fields the user
  // hasn't touched. Tags split into nlpTags and manualTags (union displayed).

  const [dateValue, setDateValue] = useState<string | null>(() =>
    dateActiveToday ? viewDay : null
  );
  const [endDateValue, setEndDateValue] = useState<string | null>(null);
  const [priorityValue, setPriorityValue] = useState<PagePriority>(0);
  const [folderValue, setFolderValue] = useState<string | null>(initialFolderId);
  const [nlpTags, setNlpTags] = useState<string[]>([]);
  const [manualTags, setManualTags] = useState<string[]>([]);
  const tagsValue = [...new Set([...nlpTags, ...manualTags])];

  const [dateManual, setDateManual] = useState(dateActiveToday);
  const [priorityManual, setPriorityManual] = useState(false);
  const [folderManual, setFolderManual] = useState(false);
  const [rruleValue, setRruleValue] = useState<string | null>(null);
  const [rruleManual, setRruleManual] = useState(false);
  const [finiteLabel, setFiniteLabel] = useState<string | null>(null);
  // Preview only — reminders have no chip to set them from here (the picker
  // needs a page id), so the parse is the single source and submit re-reads it.
  const [reminderPreview, setReminderPreview] = useState<number[]>([]);

  const inputRef = useRef<HTMLInputElement>(null);
  const placeholder = useQuickAddPlaceholder(true);

  // Parsed every keystroke rather than on the chips' debounce, so a colour never trails its word.
  const liveParse = inputValue.trim() ? firstParsed(parseInput(inputValue)) : undefined;
  const highlightTokens = liveParse ? quickAddHighlightTokens(inputValue, liveParse.title) : [];
  const typedFolder = liveParse?.folderQuery
    ? fuzzyMatchFolder(liveParse.folderQuery, creatableFolders)
    : undefined;

  function refocusInput() {
    inputRef.current?.focus();
  }

  useEffect(() => {
    if (addedFeedback !== null) return;
    inputRef.current?.focus();
  }, [addedFeedback]);

  // Cmd+T — schedule the new page for today (all-day). Acts as a sticky default;
  // an NLP-parsed date in the input still wins at submit (see resolvedDate below).
  useKeyboardShortcut(
    "Mod+T",
    () => {
      setDateValue(localToday());
      setEndDateValue(null);
      setDateManual(true);
      inputRef.current?.focus();
    },
    { allowInInputs: true, group: "Quick add", label: "Schedule for today", preventDefault: true }
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!inputValue.trim()) {
        if (!dateManual) {
          setDateValue(null);
          setEndDateValue(null);
        }
        if (!priorityManual) setPriorityValue(0);
        if (!folderManual) setFolderValue(initialFolderId);
        setNlpTags([]);
        if (!rruleManual) setRruleValue(null);
        setFiniteLabel(null);
        setReminderPreview([]);
        return;
      }

      const result = parseInput(inputValue);
      const parsed = firstParsed(result);
      if (!parsed) return;

      // Finite recurrence stays a separate label: it produces N independent pages, not a rule.
      if (result.type === "recurring") {
        if (!rruleManual) setRruleValue(result.rrule);
        setFiniteLabel(null);
      } else if (result.type === "finite") {
        if (!rruleManual) setRruleValue(null);
        setFiniteLabel(`${result.count} occurrence${result.count === 1 ? "" : "s"}`);
      } else {
        if (!rruleManual) setRruleValue(null);
        setFiniteLabel(null);
      }

      if (!dateManual) {
        // Recurring results without an explicit date anchor to today so the
        // chip matches what submit will do (resolvedDate ?? localToday()).
        const effectiveStart =
          parsed.scheduledStart ?? (result.type === "recurring" ? localToday() : null);
        setDateValue(effectiveStart);
        setEndDateValue(parsed.scheduledEnd ?? null);
      }

      if (!priorityManual) {
        setPriorityValue(
          parsed.priority === undefined || parsed.priority === null
            ? 0
            : (NLP_PRIORITY_MAP[parsed.priority] ?? 0)
        );
      }

      if (!folderManual) {
        if (parsed.folderQuery) {
          const match = fuzzyMatchFolder(parsed.folderQuery, creatableFolders);
          setFolderValue(
            match ? match.id : parsed.folderQuery.toLowerCase() === "inbox" ? null : folderValue
          );
        } else {
          setFolderValue(initialFolderId);
        }
      }

      setNlpTags(parsed.tags.length > 0 ? [...new Set(parsed.tags)] : []);
      setReminderPreview(parsed.reminderMinutes ?? []);
    }, 200);

    return () => clearTimeout(timer);
  }, [
    inputValue,
    folders,
    initialFolderId,
    folderValue,
    dateManual,
    priorityManual,
    folderManual,
    rruleManual,
  ]);

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.metaKey || event.ctrlKey) {
        void handleSubmitBatch();
      } else if (event.shiftKey) {
        void handleSubmitAndOpen();
      } else {
        void handleSubmit();
      }
    }
  }

  /** Shared submission logic. Null when the line was empty or the write was refused. */
  async function submitPage(): Promise<Added | null> {
    const trimmed = inputValue.trim();
    if (!trimmed) {
      setShake(true);
      setValidationError("Enter a title before adding.");
      inputRef.current?.focus();
      return null;
    }
    setValidationError(null);
    setSubmitError(null);

    const result = parseInput(trimmed);
    try {
      return await executeCreate(result);
    } catch (e) {
      log.error("quick add failed", e);
      setSubmitError(storageErrorUserMessage(toStorageError(e), "adding the page"));
      inputRef.current?.focus();
      return null;
    }
  }

  async function executeCreate(result: ParseResult): Promise<Added | null> {
    const parsed = firstParsed(result);

    let resolvedFolderId = folderValue;
    if (parsed?.folderQuery) {
      const match = fuzzyMatchFolder(parsed.folderQuery, creatableFolders);
      if (match) {
        resolvedFolderId = match.id;
      } else if (parsed.folderQuery.toLowerCase() === "inbox") {
        resolvedFolderId = null;
      }
    }

    const resolvedDate = parsed?.scheduledStart ?? dateValue;
    const resolvedPriority =
      parsed?.priority !== undefined
        ? parsed.priority === null
          ? 0
          : (NLP_PRIORITY_MAP[parsed.priority] ?? 0)
        : priorityValue;

    // parsed.title already has tokens stripped. If the input was only tokens ("tomorrow"), the title is
    // empty and shows as "Untitled": falling back to inputValue would persist the raw tokens.
    const title = parsed?.title ?? "";

    const finalTags = [...new Set([...(parsed?.tags ?? []), ...manualTags])];

    const patch: NewPageFields = {};
    if (resolvedPriority !== 0) patch.priority = resolvedPriority;
    if (finalTags.length > 0) patch.tags = finalTags;
    if (parsed?.content) {
      patch.content = bodyToTiptap(parsed.content);
    }

    async function writeReminders(pageId: string, inp: ParsedInput | undefined) {
      if (!storage) return;
      for (const minutesBefore of inp?.reminderMinutes ?? []) {
        await storage.createPageReminder({ minutesBefore, pageId });
      }
    }

    // Chip-set rrule takes precedence. Otherwise take the rule from *this*
    // submit's parse rather than the chip's debounced preview: an Enter inside
    // the 200ms window would otherwise read a preview that never ran and commit
    // a plain page. Every other field below already reads the fresh parse.
    const resolvedRrule = rruleManual
      ? rruleValue
      : result.type === "recurring"
        ? result.rrule
        : null;

    if (resolvedRrule) {
      const page = await createPage({ folderId: resolvedFolderId, title, ...patch });

      const tz = getLocalTimezone();
      // Snap onto the first date the rule permits: a chip-set M/W/F rule on a Sunday must start Monday. An
      // NLP rrule can land off-pattern too ("on wednesday every monday"); the end travels with the start.
      const { end: ruleEnd, start: ruleStart } = snapScheduleToRule(
        resolvedRrule,
        resolvedDate ?? localToday(),
        parsed?.scheduledEnd
      );
      await createRecurrence({
        pageId: page.id,
        rrule: resolvedRrule,
        scheduledStart: ruleStart,
        ...(ruleEnd ? { scheduledEnd: ruleEnd } : {}),
        timezone: tz,
      });
      updatePage(page.id, {
        scheduledStart: ruleStart,
        ...(ruleEnd ? { scheduledEnd: ruleEnd } : {}),
      });
      await writeReminders(page.id, parsed);
      return { count: 1, page: { ...page, scheduledStart: ruleStart } };
    }

    if (result.type === "finite") {
      let first: Page | null = null;
      for (const inp of result.inputs) {
        const finPatch: NewPageFields = {};
        if (resolvedPriority !== 0) finPatch.priority = resolvedPriority;
        const finTags = [...new Set([...inp.tags, ...manualTags])];
        if (finTags.length > 0) finPatch.tags = finTags;
        if (inp.content) {
          finPatch.content = bodyToTiptap(inp.content);
        }
        const pg = await createPage({
          folderId: resolvedFolderId,
          title: inp.title || title,
          ...finPatch,
        });
        first ??= { ...pg, scheduledStart: inp.scheduledStart ?? null };
        if (inp.scheduledStart) {
          await scheduleOnce(pg.id, inp.scheduledStart, inp.scheduledEnd);
        }
        await writeReminders(pg.id, inp);
      }
      return first ? { count: result.inputs.length, page: first } : null;
    }

    const page = await createPage({ folderId: resolvedFolderId, title, ...patch });

    if (resolvedDate) {
      const resolvedEnd = parsed?.scheduledEnd ?? endDateValue ?? undefined;
      await scheduleOnce(page.id, resolvedDate, resolvedEnd);
    }
    await writeReminders(page.id, parsed);

    return { count: 1, page: { ...page, scheduledStart: resolvedDate } };
  }

  async function handleSubmit() {
    const added = await submitPage();
    if (added === null) return;

    onClose();
    sayWhereItWent(added);
  }

  /** Silent when the page landed in the list on screen. Names the folder or the Inbox, never
   *  Upcoming, whose week a later date falls outside. */
  function sayWhereItWent({ count, page }: Added) {
    const isInView = belongsToView(page, activeViewId, localToday());
    if (isInView) return;

    const folder = folders.find((f) => f.id === page.folderId);
    const place = folder ? folder.name || "Untitled" : "Inbox";
    const label = count === 1 ? `Added to ${place}` : `Added ${count} pages to ${place}`;
    showNoticeWithAction(label, {
      label: "View",
      onClick: () => showList(folder?.id ?? "inbox"),
    });
  }

  function showList(viewId: string) {
    setActiveViewId(viewId);

    if (isPageListOverlaid) {
      setPageListDrawerOpen(true);
      return;
    }

    setFocusZen(false);
    setSidebarCollapsed(false);
  }

  async function handleSubmitAndOpen() {
    const result = await submitPage();
    if (result === null) return;
    openPage(result.page.id, { focusBody: true });
    onClose();
  }

  /** Cmd+Enter: commit, show brief confirmation, then reset fields to add another in the same folder scope. */
  async function handleSubmitBatch() {
    const result = await submitPage();
    if (result === null) return;

    setAddedFeedback(result.page.title);
    setInputValue("");
    setDateValue(null);
    setEndDateValue(null);
    setPriorityValue(0);
    setNlpTags([]);
    setManualTags([]);
    setRruleValue(null);
    setRruleManual(false);
    setFiniteLabel(null);
    setReminderPreview([]);
    setDateManual(false);
    setPriorityManual(false);
    setTimeout(() => {
      setAddedFeedback(null);
    }, 1000);
  }

  return (
    <>
      <div className="px-5 pt-4 pb-3">
        {addedFeedback !== null ? (
          <p className="truncate text-2xl text-muted-foreground">
            <span className="mr-1.5 text-action">✓</span>
            {addedFeedback}
          </p>
        ) : (
          <QuickAddInput
            aria-describedby="quick-add-error"
            aria-invalid={validationError !== null || submitError !== null}
            aria-label="Quick add input"
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            className={cn("placeholder:text-subtle", shake && "animate-shake")}
            folderColor={typedFolder?.color ?? null}
            onAnimationEnd={() => setShake(false)}
            onChange={(event) => {
              setInputValue(event.target.value);
              if (validationError !== null) setValidationError(null);
              if (submitError !== null) setSubmitError(null);
            }}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            ref={inputRef}
            tokens={highlightTokens}
            value={inputValue}
          />
        )}
        {submitError !== null && (
          <p className="mt-1.5 text-xs text-destructive" role="alert">
            {submitError}
          </p>
        )}
        {/* Screen-reader-only; sighted users see the shake. aria-live="assertive" interrupts. A refused write
            announces through its own visible `role="alert"` instead, so it stays one copy. */}
        <div aria-atomic="true" aria-live="assertive" className="sr-only" id="quick-add-error">
          {validationError ?? ""}
        </div>
      </div>

      <div className="flex items-center gap-ui-xs px-5 pb-3">
        <PageMetadataChips
          groups={[
            {
              chips: [
                {
                  kind: "folder",
                  props: {
                    folders,
                    onChange: (id) => {
                      setFolderValue(id);
                      setFolderManual(true);
                      // Synchronous refocus: onCloseAutoFocus fires later, and "pick folder, press Enter" needs focus on the
                      // input before the next keypress.
                      refocusInput();
                    },
                    onClose: refocusInput,
                    value: folderValue,
                  },
                },
              ],
              key: "folder",
            },
            {
              chips: [
                {
                  kind: "date",
                  props: {
                    endValue: endDateValue,
                    onChange: (d) => {
                      setDateValue(d);
                      setDateManual(true);
                    },
                    onClose: refocusInput,
                    onEndChange: (d) => {
                      setEndDateValue(d);
                      setDateManual(true);
                    },
                    value: dateValue,
                  },
                },
                {
                  kind: "recurrence",
                  props: {
                    anchorDate: dateValue,
                    onChange: (rrule) => {
                      setRruleValue(rrule);
                      setRruleManual(true);
                      if (rrule && !dateValue) {
                        setDateValue(localToday());
                        setDateManual(true);
                      }
                      refocusInput();
                    },
                    onClose: refocusInput,
                    rrule: rruleValue,
                    variant: "compact",
                    ...(finiteLabel ? { overrideLabel: finiteLabel } : {}),
                  },
                },
                // Read-only echo: the reminder picker needs a page, so before there is one the input is the only way
                // to set this, and the chip shows it landed.
                reminderPreview.length > 0 && {
                  id: "reminder-preview",
                  kind: "node" as const,
                  node: (
                    <span
                      className={cn(propertyChipClass(true), "cursor-default")}
                      title="Reminder from the text you typed"
                    >
                      <Bell className="h-3.5 w-3.5 shrink-0" />
                      {reminderPreview.map(reminderChipLabel).join(", ")}
                    </span>
                  ),
                },
              ],
              key: "schedule",
            },
            {
              chips: [
                {
                  kind: "priority",
                  props: {
                    onClose: refocusInput,
                    onSelect: (p) => {
                      setPriorityValue(p);
                      setPriorityManual(true);
                    },
                    priority: priorityValue,
                    variant: "byline",
                  },
                },
              ],
              key: "priority",
            },
            {
              chips: [
                {
                  kind: "tags",
                  props: {
                    allTags: allTagNames,
                    onClose: refocusInput,
                    onToggle: (name) => {
                      if (tagsValue.includes(name)) {
                        setNlpTags((prev) => prev.filter((t) => t !== name));
                        setManualTags((prev) => prev.filter((t) => t !== name));
                      } else {
                        setManualTags((prev) => [...prev, name]);
                      }
                    },
                    selected: tagsValue,
                  },
                },
              ],
              key: "tags",
            },
          ]}
          layout="chips"
        />

        <button
          className="ml-auto flex shrink-0 items-center gap-1.5 rounded-md bg-interactive-fill px-3 py-1 text-sm font-medium text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => void handleSubmit()}
        >
          Add
          <span aria-hidden="true">↵</span>
        </button>
      </div>

      <div
        aria-hidden="true"
        className="flex items-center gap-4 border-t border-border-hairline px-5 py-2 text-xs text-subtle"
        data-testid="quick-add-keys"
      >
        <KeyHint keys="↵" label="Add" />
        <KeyHint keys="⇧↵" label="Add and open" />
        <KeyHint keys="esc" label="Close" />
      </div>
    </>
  );
}
