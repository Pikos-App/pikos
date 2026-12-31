// key={page.id} in parent resets all state on page switch.

import type { Page, PagePriority, PageStatus } from "@pikos/core";
import { viewerStart } from "@pikos/core";
import type { JSONContent } from "@tiptap/core";
import { CalendarOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";
import { NOTICE_TONES } from "@/shared/components/noticeTones";
import { SyncedEventDetails } from "@/shared/components/SyncedEventDetails";
import { SyncedLockHint } from "@/shared/components/SyncedLockHint";
import { LINE_WIDTH_CLASS } from "@/shared/constants/editor";
import { useEditorSettings } from "@/shared/context/EditorSettingsContext";
import { usePages } from "@/shared/context/PagesContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { usePageMetadataWrites } from "@/shared/hooks/usePageMetadataWrites";
import { useRecurringStatusToggle } from "@/shared/hooks/useRecurringStatusToggle";
import { useShowInCalendar } from "@/shared/hooks/useShowInCalendar";
import { tryParseTiptapJson } from "@/shared/utils/jsonContent";

import { useCaretAtEndOnFocus } from "../hooks/useCaretAtEndOnFocus";
import { Byline } from "./Byline";
import { CalendarDescriptionNotice } from "./CalendarDescriptionNotice";
import { DateDoneNote } from "./DateDoneNote";

interface MetadataHeaderProps {
  page: Page;
  onFocusEditor: () => void;
  /** Appends a document to the end of the body through the editor's own insert path,
   *  so the write marks the page owned exactly as typing would. False when nothing went in. */
  onAppendToBody: (doc: JSONContent) => boolean;
}

export function MetadataHeader({ onAppendToBody, onFocusEditor, page }: MetadataHeaderProps) {
  const { clearPendingDescription, flushPage, folders, tags, updatePage } = usePages();
  const { changeRecurrence, toggleTag } = usePageMetadataWrites();
  const togglePageStatus = useRecurringStatusToggle();
  const { lineWidth } = useEditorSettings();
  const showInCalendar = useShowInCalendar();
  const { storage } = useWorkspace();
  const allTagNames = tags.map((t) => t.name);

  function handleStatusChange(status: PageStatus) {
    togglePageStatus(page, status);
  }

  // Read before the clear, which drops the text the document is built from; kept parked when it
  // couldn't go in, such as a page switched away from while it was read.
  async function handleAppendDescription() {
    if (!storage) return;

    const raw = await storage.pendingDescriptionDocument(page.id);
    const doc = tryParseTiptapJson(raw, "appending a calendar description");
    const isResolved = raw === null || (doc !== null && onAppendToBody(doc));
    if (isResolved) await clearPendingDescription(page.id);
  }

  function handleFolderChange(folderId: string | null) {
    updatePage(page.id, { folderId });
  }

  function handlePriorityChange(priority: PagePriority) {
    updatePage(page.id, { priority });
  }

  function handleOpenInCalendar() {
    showInCalendar(page.id, viewerStart(page)!);
  }

  const [titleValue, setTitleValue] = useState(page.title ?? "");
  const [titleFocused, setTitleFocused] = useState(false);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const titleDivRef = useRef<HTMLDivElement>(null);
  const titleHeightRef = useRef<number | undefined>(undefined);

  const [prevTitle, setPrevTitle] = useState(page.title ?? "");
  if ((page.title ?? "") !== prevTitle) {
    // An open field takes a title changed elsewhere unless it holds typing the store hasn't shown.
    const isTypingAhead = titleFocused && titleValue !== prevTitle;
    setPrevTitle(page.title ?? "");
    if (!isTypingAhead) setTitleValue(page.title ?? "");
  }

  function handleTitleFocus() {
    // Measure div height before swapping so textarea starts at exactly the same size.
    if (titleDivRef.current) {
      titleHeightRef.current = titleDivRef.current.offsetHeight;
    }
    setTitleFocused(true);
  }

  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    // Shrink to 0 to measure true scrollHeight. On first mount after focus, start from the div's
    // measured height so the first frame doesn't shift.
    el.style.height = titleHeightRef.current !== undefined ? `${titleHeightRef.current}px` : "0";
    titleHeightRef.current = undefined;
    el.style.height = `${el.scrollHeight}px`;
  }, [titleValue, titleFocused]);

  useCaretAtEndOnFocus(titleRef, titleFocused);

  function handleTitleChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const next = e.target.value;
    setTitleValue(next);
    updatePage(page.id, { title: next });
  }

  const [subtitleValue, setSubtitleValue] = useState(page.subtitle ?? "");
  const [subtitleFocused, setSubtitleFocused] = useState(false);
  const subtitleRef = useRef<HTMLTextAreaElement>(null);
  const subtitleDivRef = useRef<HTMLDivElement>(null);
  const subtitleHeightRef = useRef<number | undefined>(undefined);

  const [prevSubtitle, setPrevSubtitle] = useState(page.subtitle ?? "");
  if ((page.subtitle ?? "") !== prevSubtitle) {
    const isTypingAhead = subtitleFocused && subtitleValue !== prevSubtitle;
    setPrevSubtitle(page.subtitle ?? "");
    if (!isTypingAhead) setSubtitleValue(page.subtitle ?? "");
  }

  const hasSubtitle = subtitleValue.trim() !== "";

  function handleSubtitleFocus() {
    if (subtitleDivRef.current) {
      subtitleHeightRef.current = subtitleDivRef.current.offsetHeight;
    }
    setSubtitleFocused(true);
  }

  useEffect(() => {
    const el = subtitleRef.current;
    if (!el) return;
    el.style.height =
      subtitleHeightRef.current !== undefined ? `${subtitleHeightRef.current}px` : "0";
    subtitleHeightRef.current = undefined;
    el.style.height = `${el.scrollHeight}px`;
  }, [subtitleValue, subtitleFocused]);

  useCaretAtEndOnFocus(subtitleRef, subtitleFocused);

  function handleSubtitleChange(e: React.ChangeEvent<HTMLTextAreaElement>) {
    const next = e.target.value;
    setSubtitleValue(next);
    updatePage(page.id, { subtitle: next });
  }

  /** Leaving a metadata field writes it out now, not on the debounce. The window blur listener below
   *  fires only when the whole app loses focus, so without this a click from the title into the body
   *  left the edit unwritten for 800ms, and a quit in that window dropped it. */
  function commitField() {
    void flushPage(page.id);
  }

  useEffect(() => {
    function handleBlur() {
      void flushPage(page.id);
    }
    window.addEventListener("blur", handleBlur);
    return () => window.removeEventListener("blur", handleBlur);
  }, [flushPage, page.id]);

  // A missing scheduleLocked flag defaults to editable (native); detached pages
  // unlock (sync_state !== 'active') but stay flagged as disconnected.
  const titleLocked = page.scheduleLocked;
  const detached = page.syncState === "detached";
  const calendarName = folders.find((f) => f.id === page.folderId)?.name ?? "the calendar";
  // Only a locked (active-sync) page ever carries a withheld upstream description.
  const showDescriptionNotice = titleLocked && !!page.pendingDescription;

  return (
    <div className="shrink-0">
      <div className={`mx-auto ${LINE_WIDTH_CLASS[lineWidth] ?? "max-w-[640px]"} px-8`}>
        {detached && (
          <div
            className={cn(
              "mt-10 flex items-center gap-2 rounded-md px-3 py-2 text-text-primary",
              NOTICE_TONES.warning.className
            )}
          >
            <CalendarOff
              aria-hidden="true"
              className={cn("shrink-0", NOTICE_TONES.warning.iconClassName)}
              size={14}
            />
            <span className="type-ui-sm">
              {page.detachIsReversible
                ? `The ${calendarName} calendar is turned off. Turn it back on and this page rejoins.`
                : `Removed from the ${calendarName} calendar. This is a regular page now.`}
            </span>
          </div>
        )}
        {showDescriptionNotice && (
          <CalendarDescriptionNotice
            onAppend={() => void handleAppendDescription()}
            onDismiss={() => void clearPendingDescription(page.id)}
            text={page.pendingDescription!}
          />
        )}
        <div
          className={`flex items-start gap-2 ${detached || showDescriptionNotice ? "pt-2 pb-1" : "pt-12 pb-1"}`}
        >
          <div className="min-w-0 flex-1">
            {titleFocused && !titleLocked ? (
              <textarea
                aria-label="Page title"
                autoCapitalize="off"
                autoComplete="off"
                autoCorrect="off"
                className="type-page-title [margin:0] block w-full resize-none overflow-hidden bg-transparent [padding:0] outline-none [border:none] placeholder:text-faint"
                onBlur={() => {
                  setTitleFocused(false);
                  commitField();
                }}
                onChange={handleTitleChange}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    setTitleFocused(false);
                    commitField();
                    if (hasSubtitle) handleSubtitleFocus();
                    else onFocusEditor();
                  }
                  if (e.key === "Escape") {
                    e.preventDefault();
                    onFocusEditor();
                  }
                }}
                placeholder="Untitled"
                ref={titleRef}
                rows={1}
                value={titleValue}
              />
            ) : titleLocked ? (
              <div className="flex items-center gap-2">
                <div
                  aria-label="Page title"
                  // eslint-disable-next-line pikos/no-bare-outline-none -- a locked title is read-only text, reached only to be read aloud
                  className="type-page-title line-clamp-2 min-w-0 cursor-default bg-transparent outline-none"
                  ref={titleDivRef}
                >
                  {titleValue || <span className="text-faint">Untitled</span>}
                </div>
                <SyncedLockHint size={14} />
              </div>
            ) : (
              <div
                aria-label="Page title"
                // eslint-disable-next-line pikos/no-bare-outline-none -- focus swaps this for the title field, where the caret shows it
                className="type-page-title line-clamp-2 w-full cursor-text bg-transparent outline-none"
                onClick={handleTitleFocus}
                onFocus={handleTitleFocus}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleTitleFocus();
                  }
                }}
                ref={titleDivRef}
                role="button"
                tabIndex={0}
              >
                {titleValue || <span className="text-faint">Untitled</span>}
              </div>
            )}
          </div>
        </div>

        {subtitleFocused ? (
          <textarea
            aria-label="Page subtitle"
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            className="[margin-inline:0] mt-0.5 [margin-bottom:0] block min-h-[1.6em] w-full resize-none overflow-hidden bg-transparent [padding:0] text-lg leading-[1.6] font-normal text-muted-foreground outline-none [border:none]"
            onBlur={() => {
              setSubtitleFocused(false);
              commitField();
            }}
            onChange={handleSubtitleChange}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onFocusEditor();
              }
              if (e.key === "Escape") {
                e.preventDefault();
                onFocusEditor();
              }
              if (e.key === "Tab" && !e.shiftKey) {
                e.preventDefault();
                onFocusEditor();
              }
            }}
            ref={subtitleRef}
            rows={1}
            value={subtitleValue}
          />
        ) : hasSubtitle ? (
          <div
            aria-label="Page subtitle"
            // eslint-disable-next-line pikos/no-bare-outline-none -- focus swaps this for the description field, where the caret shows it
            className="mt-0.5 min-h-[1.6em] w-full cursor-text text-lg leading-[1.6] font-normal text-muted-foreground outline-none"
            onClick={handleSubtitleFocus}
            onFocus={handleSubtitleFocus}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleSubtitleFocus();
              }
            }}
            ref={subtitleDivRef}
            role="button"
            tabIndex={0}
          >
            <span className="line-clamp-3">{subtitleValue}</span>
          </div>
        ) : null}

        {/* The body's own top padding makes up the rest of the 20pt under the hairline. */}
        <div className="mb-2 border-b border-border-hairline">
          <div className="min-w-0">
            <Byline
              allTags={allTagNames}
              folders={folders}
              onFolderChange={handleFolderChange}
              {...(page.scheduledStart ? { onOpenInCalendar: handleOpenInCalendar } : {})}
              onPriorityChange={handlePriorityChange}
              onRecurrenceChange={(rrule) => void changeRecurrence(page, rrule)}
              onStatusChange={handleStatusChange}
              onTagToggle={(name) => toggleTag(page, name)}
              page={page}
            />
            <DateDoneNote page={page} />
          </div>

          {titleLocked && (
            <SyncedEventDetails
              attendees={page.mirrorAttendees}
              className="pb-4"
              location={page.mirrorLocation}
            />
          )}
        </div>
      </div>
    </div>
  );
}
