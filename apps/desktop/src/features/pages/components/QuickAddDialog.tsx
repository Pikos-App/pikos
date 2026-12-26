// NLP parsing previews on type (debounced 200ms) and never modifies the input; on submit the parser
// extracts the title and metadata from the full input.
//
// A thin shell plus a body that unmounts on close, so reopening resets all state via useState
// initializers with no reset effect.

import type { Page, PagePriority, ParsedInput, ParseResult } from "@pikos/core";
import {
  computeScheduleTransition,
  datesNewPageToday,
  DAY_BEFORE_MINUTES,
  folderIdForNewPage,
  fuzzyMatchFolder,
  getLocalTimezone,
  isAllDayIso,
  localToday,
  NLP_PRIORITY_MAP,
  parseInput,
  quickAddHighlightTokens,
  snapScheduleToRule,
  storageErrorUserMessage,
  toStorageError,
  writableFolders,
} from "@pikos/core";
import { Bell } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState } from "react";
import type React from "react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import {
  FLOATING_PANEL_CLASS,
  FLOATING_PANEL_OVERLAY_CLASS,
} from "@/shared/components/floatingPanel";
import { KeyboardShortcut } from "@/shared/components/KeyboardShortcut";
import { Keycap } from "@/shared/components/Keycap";
import { PageMetadataChips } from "@/shared/components/PageMetadataChips";
import { propertyChipClass } from "@/shared/components/propertyChip";
import { MOD_KEY_SPOKEN } from "@/shared/constants/platform";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { usePages } from "@/shared/context/PagesContext";
import { useUI } from "@/shared/context/UIContext";
import type { NewPageFields } from "@/shared/context/usePageWrites";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { useCalendarDayInView } from "@/shared/hooks/useCalendarDays";
import { useKeyboardShortcut } from "@/shared/keyboard/useKeyboard";
import { createLogger } from "@/shared/logger";
import { showQuickAddLanding } from "@/shared/quickAddGhost";

import { useQuickAddPlaceholder } from "../hooks/useQuickAddPlaceholder";
import { type Added, useShowWhereAdded } from "../hooks/useShowWhereAdded";
import type { QuickAddDraft } from "./quickAddDraft";
import { forgetQuickAddDraft, keepQuickAddDraft, recentQuickAddDraft } from "./quickAddDraft";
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

function firstParsed(result: ParseResult): ParsedInput | undefined {
  return result.type === "finite" ? result.inputs[0] : result.input;
}

interface Schedule {
  start: string | null;
  end: string | null;
}

const NO_SCHEDULE: Schedule = { end: null, start: null };

function typedSchedule(result: ParseResult | undefined): Schedule {
  const parsed = result && firstParsed(result);
  return { end: parsed?.scheduledEnd ?? null, start: parsed?.scheduledStart ?? null };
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
  const { markInCalendar, showWhereAdded } = useShowWhereAdded();
  const bodyRef = useRef<QuickAddBodyHandle>(null);

  // Mod+N opens the dialog from anywhere; idempotent when already open.
  useKeyboardShortcut("Mod+N", () => setOpenDialog("quick-add"), {
    allowInInputs: true,
    group: "Pages",
    label: "New page",
  });

  /** Only a close the person asked for, like Escape or a click away, comes through here: adding a
   *  page closes through `onClose`, and leaves no draft. */
  function handleOpenChange(next: boolean) {
    const draft = next ? null : bodyRef.current?.draft();
    if (draft) keepQuickAddDraft(draft);
    setOpenDialog(next ? "quick-add" : null);
  }

  return (
    <Dialog onOpenChange={handleOpenChange} open={isOpen}>
      <DialogContent
        aria-label="Quick Add"
        className={FLOATING_PANEL_CLASS}
        overlayClassName={FLOATING_PANEL_OVERLAY_CLASS}
      >
        {/* Radix requires a title + description for screen readers; sr-only
            keeps the input-first surface visually clean. */}
        <DialogTitle className="sr-only">Quick Add</DialogTitle>
        <DialogDescription className="sr-only">
          Type a title with optional date, time, tags, folder, and recurrence shortcuts. Enter
          commits, {MOD_KEY_SPOKEN}+Enter commits and stays open for the next page, Shift+Enter
          commits and opens the new page.
        </DialogDescription>
        {isOpen && (
          <QuickAddDialogBody
            onAdded={showWhereAdded}
            onBatchAdded={markInCalendar}
            onClose={() => setOpenDialog(null)}
            ref={bodyRef}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

interface QuickAddBodyHandle {
  draft: () => QuickAddDraft;
}

interface QuickAddDialogBodyProps {
  /** Enter added a page and the dialog has closed. */
  onAdded: (added: Added) => void;
  /** Cmd+Enter added a page and the dialog stays open. */
  onBatchAdded: (added: Added) => void;
  onClose: () => void;
  ref: React.Ref<QuickAddBodyHandle>;
}

/** Whether one edit swapped the whole line for something else, rather than changing part of it.
 *  Typing over a selected line leaves one letter, which can happen to match the old line's first. */
function isReplaced(before: string, after: string): boolean {
  const isCleared = after.trim() === "";
  const isTypedOver = after.length === 1 && before.length > 2;
  const isPastedOver = after[0] !== before[0] && after.slice(-1) !== before.slice(-1);

  return isCleared || isTypedOver || isPastedOver;
}

function QuickAddDialogBody({ onAdded, onBatchAdded, onClose, ref }: QuickAddDialogBodyProps) {
  const { createPage, createRecurrence, folders, scheduleOnce, tags, updatePage } = usePages();
  const allTagNames = tags.map((t) => t.name);
  const { activeViewId, dialogPrefill, openPage, rightPanel } = useUI();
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

  // Words opened with on purpose, like a prefill, win over words closed by accident.
  const [draft] = useState(() => (dialogPrefill ? null : recentQuickAddDraft()));
  const [isDraftHeld, setIsDraftHeld] = useState(draft !== null);
  const [inputValue, setInputValue] = useState(() => dialogPrefill ?? draft?.text ?? "");
  const [shake, setShake] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  // A refused write needs words on screen. The empty-title case explains itself
  // through the shake and the input the user is still looking at; a storage
  // failure leaves nothing to look at, so it renders rather than only announcing.
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [addedFeedback, setAddedFeedback] = useState<string | null>(null);

  // Each field has an NLP-set value and a "manually set" flag; runPreview updates only fields the user
  // hasn't touched. Tags split into nlpTags and manualTags (union displayed).

  const [defaultDate] = useState<string | null>(() => (dateActiveToday ? viewDay : null));
  /** Set by hand, from the date chip or Cmd+T, and dropped when a date or time is typed after it. */
  const [pickedSchedule, setPickedSchedule] = useState<Schedule | null>(
    () => draft?.pickedSchedule ?? null
  );
  const [priorityValue, setPriorityValue] = useState<PagePriority>(() => draft?.priority ?? 0);
  const [folderValue, setFolderValue] = useState<string | null>(() =>
    draft?.folderId ? draft.folderId.value : initialFolderId
  );
  const [nlpTags, setNlpTags] = useState<string[]>([]);
  const [manualTags, setManualTags] = useState<string[]>(() => draft?.manualTags ?? []);
  const tagsValue = [...new Set([...nlpTags, ...manualTags])];

  const [priorityManual, setPriorityManual] = useState(() => draft?.priority != null);
  const [folderManual, setFolderManual] = useState(() => draft?.folderId != null);
  const [rruleValue, setRruleValue] = useState<string | null>(() => draft?.rrule?.value ?? null);
  const [rruleManual, setRruleManual] = useState(() => draft?.rrule != null);
  const [finiteLabel, setFiniteLabel] = useState<string | null>(null);
  // Preview only — reminders have no chip to set them from here (the picker
  // needs a page id), so the parse is the single source and submit re-reads it.
  const [reminderPreview, setReminderPreview] = useState<number[]>([]);

  const inputRef = useRef<HTMLInputElement>(null);
  const placeholder = useQuickAddPlaceholder(true);

  // Parsed every keystroke rather than on the chips' debounce, so a colour never trails its word.
  const liveResult = inputValue.trim() ? parseInput(inputValue) : undefined;
  const liveParse = liveResult && firstParsed(liveResult);
  const highlightTokens = liveParse ? quickAddHighlightTokens(inputValue, liveParse.title) : [];
  const typedFolder = liveParse?.folderQuery
    ? fuzzyMatchFolder(liveParse.folderQuery, creatableFolders)
    : undefined;

  /** Read from a parse rather than from `rruleValue`, whose debounce an Enter typed straight after the
   *  words can beat. */
  function ruleFor(result: ParseResult | undefined): string | null {
    if (rruleManual) return rruleValue;
    return result?.type === "recurring" ? result.rrule : null;
  }

  /** What the date chip shows and what's saved, so the two can't differ. */
  function scheduleFor(result: ParseResult | undefined): Schedule {
    const rule = ruleFor(result);
    const typed = typedSchedule(result);

    // A line that makes several pages dates each one itself, so there's no one day to pick.
    const isSeveralPages = !rule && result?.type === "finite";
    if (isSeveralPages) return typed;

    const schedule = pickedSchedule ?? (typed.start ? typed : { end: null, start: defaultDate });
    if (!rule) return schedule;

    // A rule starts on the first day it allows: Mon/Wed/Fri picked on a Sunday starts Monday.
    const { end, start } = snapScheduleToRule(
      rule,
      schedule.start ?? localToday(),
      schedule.end ?? undefined
    );
    return { end: end ?? null, start };
  }

  const schedule = scheduleFor(liveResult);
  const landingStart =
    schedule.start !== null && !isAllDayIso(schedule.start) ? schedule.start : null;
  const landingColor =
    typedFolder?.color ?? folders.find((folder) => folder.id === folderValue)?.color ?? undefined;

  useEffect(() => {
    showQuickAddLanding(
      landingStart ? { end: schedule.end, folderColor: landingColor, start: landingStart } : null
    );
  }, [landingStart, schedule.end, landingColor]);

  useEffect(() => () => showQuickAddLanding(null), []);

  /** Lets go of the picks that came back with a draft, once its words are gone. One picked since
   *  the dialog opened stays. */
  function dropDraftPicks(from: QuickAddDraft) {
    setIsDraftHeld(false);
    if (pickedSchedule === from.pickedSchedule) setPickedSchedule(null);
    setManualTags((held) => held.filter((tag) => !from.manualTags.includes(tag)));

    if (from.priority !== null && priorityValue === from.priority) {
      setPriorityManual(false);
      setPriorityValue(0);
    }
    if (from.folderId && folderValue === from.folderId.value) {
      setFolderManual(false);
      setFolderValue(initialFolderId);
    }
    if (from.rrule && rruleValue === from.rrule.value) {
      setRruleManual(false);
      setRruleValue(null);
    }
  }

  function handleInputChange(next: string) {
    if (draft && isDraftHeld && isReplaced(inputValue, next)) dropDraftPicks(draft);
    const before = typedSchedule(liveResult);
    const typed = typedSchedule(next.trim() ? parseInput(next) : undefined);
    const isNewlyTyped =
      typed.start !== null && (typed.start !== before.start || typed.end !== before.end);

    if (isNewlyTyped) setPickedSchedule(null);
    setInputValue(next);
    if (validationError !== null) setValidationError(null);
    if (submitError !== null) setSubmitError(null);
  }

  function refocusInput() {
    inputRef.current?.focus();
  }

  useEffect(() => {
    if (addedFeedback !== null) return;
    inputRef.current?.focus();
  }, [addedFeedback]);

  // Selected, so Return adds the words and typing replaces them.
  useEffect(() => {
    if (draft) inputRef.current?.select();
  }, []);

  useImperativeHandle(ref, () => ({
    draft: () => ({
      folderId: folderManual ? { value: folderValue } : null,
      manualTags,
      pickedSchedule,
      priority: priorityManual ? priorityValue : null,
      rrule: rruleManual ? { value: rruleValue } : null,
      text: inputValue,
    }),
  }));

  useKeyboardShortcut(
    "Mod+T",
    () => {
      setPickedSchedule({ end: null, start: localToday() });
      inputRef.current?.focus();
    },
    { allowInInputs: true, group: "Quick Add", label: "Schedule for today", preventDefault: true }
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      if (!inputValue.trim()) {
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
      const added = await executeCreate(result);
      forgetQuickAddDraft();
      return added;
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

    const saved = scheduleFor(result);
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

    const resolvedRrule = ruleFor(result);

    if (resolvedRrule) {
      const page = await createPage({ folderId: resolvedFolderId, title, ...patch });

      const start = saved.start ?? localToday();
      const times = { scheduledStart: start, ...(saved.end ? { scheduledEnd: saved.end } : {}) };
      await createRecurrence({
        pageId: page.id,
        rrule: resolvedRrule,
        ...times,
        timezone: getLocalTimezone(),
      });
      updatePage(page.id, times);
      await writeReminders(page.id, parsed);
      return { count: 1, page: { ...page, scheduledStart: start } };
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

    if (saved.start) await scheduleOnce(page.id, saved.start, saved.end ?? undefined);
    await writeReminders(page.id, parsed);

    return { count: 1, page: { ...page, scheduledStart: saved.start } };
  }

  async function handleSubmit() {
    const added = await submitPage();
    if (added === null) return;

    onClose();
    onAdded(added);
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

    onBatchAdded(result);
    setAddedFeedback(result.page.title);
    setInputValue("");
    setPickedSchedule(null);
    setPriorityValue(0);
    setNlpTags([]);
    setManualTags([]);
    setRruleValue(null);
    setRruleManual(false);
    setFiniteLabel(null);
    setReminderPreview([]);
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
            aria-label="Quick Add input"
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            className={cn("placeholder:text-subtle", shake && "animate-shake")}
            folderColor={typedFolder?.color ?? null}
            onAnimationEnd={() => setShake(false)}
            onChange={(event) => handleInputChange(event.target.value)}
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
                    endValue: schedule.end,
                    onChange: (d) => {
                      if (!d) {
                        setPickedSchedule(NO_SCHEDULE);
                        return;
                      }

                      const { end, start } = computeScheduleTransition(schedule, d);
                      setPickedSchedule({ end: end ?? null, start });
                    },
                    onClose: refocusInput,
                    onEndChange: (d) => setPickedSchedule({ end: d, start: schedule.start }),
                    value: schedule.start,
                  },
                },
                {
                  kind: "recurrence",
                  props: {
                    anchorDate: schedule.start,
                    onChange: (rrule) => {
                      setRruleValue(rrule);
                      setRruleManual(true);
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

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              className="ml-auto"
              onClick={() => void handleSubmit()}
              type="button"
              variant="primary"
            >
              Add
              <Keycap aria-hidden combo="Enter" tone="onFill" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span className="flex flex-col gap-0.5">
              <span className="inline-flex items-center gap-1.5">
                Add
                <KeyboardShortcut shortcut="Enter" />
              </span>
              <span className="inline-flex items-center gap-1.5">
                Add and open
                <KeyboardShortcut shortcut="Shift+Enter" />
              </span>
            </span>
          </TooltipContent>
        </Tooltip>
      </div>
    </>
  );
}
