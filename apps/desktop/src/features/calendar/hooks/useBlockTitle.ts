import type { PageSummary, PageUpdate, QuickAddHighlightToken } from "@pikos/core";
import { quickAddHighlightTokens } from "@pikos/core";
import { useEffect, useRef, useState } from "react";

import { usePages } from "@/shared/context/PagesContext";
import { onFlushPending } from "@/shared/pendingWrites";

import { blockKey } from "../utils/blockKeys";
import { blockTitleEdit, previewTitleEdit } from "../utils/blockTitleEdit";
import { showBlockTitlePreview } from "../utils/blockTitlePreview";

/** How long typing rests before the word it stopped on counts as finished, so the last word of a
 *  title is read before Enter. Longer than the gap between a slow typist's letters. */
const WORD_PAUSE_MS = 500;

interface UseBlockTitleResult {
  /** Saves the typed title, with "Untitled" for an empty one. */
  commitNamed: () => void;
  /** Saves the typed title, and an empty one as no title. */
  commit: () => void;
  /** The typed folder's colour, or null when the title names none. */
  folderColor: string | null;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  /** What the typed title would change on the page, saved only by a commit. */
  patch: PageUpdate;
  /** The repeat the typed title names. */
  rrule: string | null;
  tokens: QuickAddHighlightToken[];
  value: string;
}

/**
 * A block's title as it's typed. Nothing is saved until it's committed, by Enter, by leaving the
 * field, or by the popover going away in any other way; until then the block draws a preview.
 */
export function useBlockTitle(
  page: PageSummary,
  onRepeat: (rrule: string) => Promise<void>
): UseBlockTitleResult {
  const { folders, updatePage } = usePages();
  const [value, setValue] = useState(page.title);
  const [savedTitle, setSavedTitle] = useState(page.title);
  const [typingAt, setTypingAt] = useState<number | null>(null);
  const pauseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Enter commits, closes the popover and blurs the field in one tick, before the state above has
  // changed; a second commit would create a second repeat.
  const committedLine = useRef<string | null>(null);
  useEffect(() => {
    committedLine.current = null;
  }, [savedTitle]);

  const line = value.trim();
  const isEdited = line !== savedTitle.trim();
  const edit =
    isEdited && line !== ""
      ? previewTitleEdit(value, typingAt, savedTitle || "Untitled", page, folders)
      : { patch: { title: line }, rrule: null };
  const title = edit.patch.title ?? "";
  const typedFolder = folders.find((f) => f.id === edit.patch.folderId);
  const shownFolder = edit.patch.folderId === undefined ? page.folderId : edit.patch.folderId;
  const shownColor = folders.find((f) => f.id === shownFolder)?.color ?? undefined;

  const key = blockKey(page);
  useEffect(() => {
    showBlockTitlePreview(
      key,
      isEdited ? { folderColor: shownColor, rrule: edit.rrule, title } : null
    );
  }, [key, isEdited, shownColor, edit.rrule, title]);

  function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const next = e.target.value;
    const caret = e.target.selectionStart ?? next.length;
    const isWordFinished = !/\S$/.test(next.slice(0, caret));

    committedLine.current = null;
    setValue(next);
    setTypingAt(isWordFinished ? null : caret);
    clearTimeout(pauseTimer.current);
    if (!isWordFinished) pauseTimer.current = setTimeout(() => setTypingAt(null), WORD_PAUSE_MS);
  }

  async function commitLine(emptyTitle: string): Promise<void> {
    const isCommitted = line === committedLine.current;
    const isUnchanged = (line || emptyTitle) === savedTitle.trim();
    if (isCommitted || isUnchanged) return;

    const { patch, rrule } = line
      ? blockTitleEdit(line, savedTitle || "Untitled", page, folders)
      : { patch: { title: emptyTitle }, rrule: null };
    const nextTitle = patch.title ?? line;

    committedLine.current = line;
    setValue(nextTitle);
    setSavedTitle(nextTitle);
    updatePage(page.id, patch);
    if (rrule) await onRepeat(rrule);
  }

  const latestCommit = useRef(() => commitLine(""));
  useEffect(() => {
    latestCommit.current = () => commitLine("");
  });

  useEffect(() => {
    const commitLatest = () => latestCommit.current();
    const unregister = onFlushPending(commitLatest);

    return () => {
      unregister();
      clearTimeout(pauseTimer.current);
      void commitLatest();
    };
  }, []);

  useEffect(() => () => showBlockTitlePreview(key, null), [key]);

  return {
    commit: () => void commitLine(""),
    commitNamed: () => void commitLine("Untitled"),
    folderColor: typedFolder?.color ?? null,
    onChange,
    patch: edit.patch,
    rrule: edit.rrule,
    tokens: isEdited ? quickAddHighlightTokens(value, title) : [],
    value,
  };
}
