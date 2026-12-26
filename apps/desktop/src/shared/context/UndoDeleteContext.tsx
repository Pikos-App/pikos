// App-wide page and folder deletion with undo. Items are soft-deleted in the DB and hidden
// immediately; Undo restores them. When the toast timer expires only local pending/hidden state
// is cleared, with no further DB write. Deleting the active page also clears the editor.

import type { Folder, PageSummary } from "@pikos/core";
import { storageErrorUserMessage, toStorageError } from "@pikos/core";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";

import type { ToastAction, ToastItem } from "@/shared/components/Toast";
import { usePages } from "@/shared/context/PagesContext";
import { useUI } from "@/shared/context/UIContext";
import { UnsavedWordsError } from "@/shared/context/useFolderWrites";
import { postNotice, subscribeNotices } from "@/shared/events/noticeBus";
import { useKeyboardShortcut } from "@/shared/keyboard/useKeyboard";
import { createLogger } from "@/shared/logger";
import { captureListMotion } from "@/shared/motion/listMotion";
import { quoteTitle } from "@/shared/utils/quoteTitle";
import { usePageLookup } from "@/shared/viewCache/useHeldPages";

export interface UndoDeleteContextValue {
  requestDeletePage: (page: Pick<PageSummary, "id" | "title">) => void;
  requestDeletePages: (pages: Pick<PageSummary, "id" | "title">[]) => void;
  requestDeleteFolder: (folder: Folder, pageCount: number) => void;
  hiddenPageIds: Set<string>;
  hiddenFolderIds: Set<string>;
  toastItems: ToastItem[];
  /** Called by Toast when the timer expires: clears local pending/hidden state only. */
  handleToastDismiss: (id: string) => void;

  requestUndoableAction: (id: string, label: string, undoFn: () => void) => void;

  /** A move's undo, in the one move notice: a later move replaces it in place, its countdown from
   *  full, and while it's up a move of the same pages keeps its undo, so Undo puts them back where
   *  they were before the first move. */
  requestMoveUndo: (pageIds: string[], label: string, undoFn: () => void) => void;

  showNotice: (label: string, durationMs?: number) => void;

  /** A notice with a button that isn't an undo, so Cmd+Z leaves it alone. */
  showNoticeWithAction: (label: string, action: ToastAction) => void;

  /** @deprecated Use hiddenPageIds instead. */
  hiddenIds: Set<string>;
}

const log = createLogger("UndoDelete");

const NOTICE_PREFIX = "notice:";
const FOLDER_UNDO_PREFIX = "folder:";
const PAGES_UNDO_PREFIX = "pages:";
const MOVE_UNDO_PREFIX = "move:";

interface MoveUndo {
  id: string;
  pageIds: string;
  undo: () => void;
}

function isUndoable(toast: ToastItem): boolean {
  return toast.action !== undefined && !toast.id.startsWith(NOTICE_PREFIX);
}

const UndoDeleteContext = createContext<UndoDeleteContextValue | null>(null);

export function UndoDeleteProvider({ children }: { children: ReactNode }) {
  const { restoreFolder, restorePage, softDeleteFolder, softDeletePage } = usePages();
  const lookup = usePageLookup();
  const { activePageId, setActivePage } = useUI();

  const pendingDeleteIds = useRef<Set<string>>(new Set());
  const [hiddenPageIds, setHiddenPageIds] = useState<Set<string>>(new Set());
  const [hiddenFolderIds, setHiddenFolderIds] = useState<Set<string>>(new Set());
  const [toastItems, setToastItems] = useState<ToastItem[]>([]);
  const undoCallbacks = useRef<Map<string, () => void>>(new Map());
  const pendingFolderIds = useRef<Set<string>>(new Set());
  const toastPageIds = useRef<Map<string, string[]>>(new Map());
  const moveUndo = useRef<MoveUndo | null>(null);

  function removeToast(id: string) {
    setToastItems((prev) => prev.filter((item) => item.id !== id));
  }

  function releasePages(toastId: string): string[] {
    const ids = toastPageIds.current.get(toastId) ?? [toastId];
    toastPageIds.current.delete(toastId);
    for (const id of ids) pendingDeleteIds.current.delete(id);
    setHiddenPageIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });

    return ids;
  }

  /** `deleted` settles once the delete is written; a restore ahead of it would be undone by it. */
  function undoPages(toastId: string, deleted: Promise<unknown>) {
    captureListMotion({ isRestoring: true });
    const ids = releasePages(toastId);
    void deleted.finally(() => Promise.all(ids.map((id) => restorePage(id))));
    removeToast(toastId);
  }

  function undoFolder(undoId: string, deleted: Promise<unknown>) {
    captureListMotion({ isRestoring: true });
    pendingDeleteIds.current.delete(undoId);
    const folderId = undoId.slice(FOLDER_UNDO_PREFIX.length);
    pendingFolderIds.current.delete(folderId);
    setHiddenFolderIds((prev) => {
      const next = new Set(prev);
      next.delete(folderId);
      return next;
    });
    void deleted.finally(() => restoreFolder(folderId));
    removeToast(undoId);
  }

  function requestDeletePages(pages: Pick<PageSummary, "id" | "title">[]) {
    const fresh = pages.filter((p) => !pendingDeleteIds.current.has(p.id));
    const [first] = fresh;
    if (!first) return;

    captureListMotion();
    const ids = fresh.map((p) => p.id);
    const isSingle = ids.length === 1;
    const toastId = isSingle ? first.id : `${PAGES_UNDO_PREFIX}${crypto.randomUUID()}`;
    for (const id of ids) pendingDeleteIds.current.add(id);
    toastPageIds.current.set(toastId, ids);
    // Close the editor if about to hide the active page, or it keeps rendering a page that no longer
    // exists in any list.
    if (activePageId && ids.includes(activePageId)) setActivePage(null);
    setHiddenPageIds((prev) => new Set([...prev, ...ids]));
    const label = isSingle ? `Deleted ${quoteTitle(first.title)}` : `Deleted ${ids.length} pages`;
    const deleted = Promise.all(ids.map((id) => softDeletePage(id)));
    setToastItems((prev) => [
      ...prev,
      { action: { label: "Undo", onClick: () => undoPages(toastId, deleted) }, id: toastId, label },
    ]);
  }

  function requestDeletePage(page: Pick<PageSummary, "id" | "title">) {
    requestDeletePages([page]);
  }

  function requestDeleteFolder(folder: Folder, pageCount: number) {
    const undoId = `${FOLDER_UNDO_PREFIX}${folder.id}`;
    if (pendingDeleteIds.current.has(undoId)) return;
    pendingDeleteIds.current.add(undoId);
    pendingFolderIds.current.add(folder.id);
    // Close the editor if the active page lives inside the folder about to be hidden.
    const activePage = activePageId ? lookup(activePageId) : null;
    if (activePage && activePage.folderId === folder.id) setActivePage(null);
    setHiddenFolderIds((prev) => new Set([...prev, folder.id]));
    const suffix =
      pageCount > 0 ? ` and its ${pageCount} ${pageCount === 1 ? "page" : "pages"}` : "";
    const deleted = softDeleteFolder(folder.id);
    setToastItems((prev) => [
      ...prev,
      {
        action: { label: "Undo", onClick: () => undoFolder(undoId, deleted) },
        duration: 16000,
        id: undoId,
        label: `Deleted ${quoteTitle(folder.name)}${suffix}`,
      },
    ]);
    deleted.catch((err: unknown) => {
      log.error(`deleting folder ${folder.id} failed`, err);
      handleToastDismiss(undoId);
      postNotice(
        err instanceof UnsavedWordsError
          ? `${quoteTitle(folder.name)} wasn’t deleted, because a page in it has changes that aren’t saved.`
          : storageErrorUserMessage(toStorageError(err), "deleting the folder")
      );
    });
  }

  function handleToastDismiss(id: string) {
    pendingDeleteIds.current.delete(id);
    undoCallbacks.current.delete(id);

    if (id.startsWith(NOTICE_PREFIX)) {
      removeToast(id);
      return;
    }

    if (id.startsWith(FOLDER_UNDO_PREFIX)) {
      const folderId = id.slice(FOLDER_UNDO_PREFIX.length);
      pendingFolderIds.current.delete(folderId);
      setHiddenFolderIds((prev) => {
        const next = new Set(prev);
        next.delete(folderId);
        return next;
      });
    } else {
      releasePages(id);
    }

    removeToast(id);
  }

  function undoableToast(id: string, label: string, undoFn: () => void): ToastItem {
    pendingDeleteIds.current.add(id);
    undoCallbacks.current.set(id, undoFn);

    return {
      action: {
        label: "Undo",
        onClick: () => {
          captureListMotion({ isRestoring: true });
          pendingDeleteIds.current.delete(id);
          undoCallbacks.current.delete(id);
          undoFn();
          removeToast(id);
        },
      },
      id,
      label,
    };
  }

  function requestUndoableAction(id: string, label: string, undoFn: () => void) {
    const toast = undoableToast(id, label, undoFn);
    setToastItems((prev) => [...prev, toast]);
  }

  function requestMoveUndo(pageIds: string[], label: string, undoFn: () => void) {
    const previous = moveUndo.current;
    const shown = previous && undoCallbacks.current.has(previous.id) ? previous : null;
    const pages = [...pageIds].sort().join(" ");
    const isSamePages = shown?.pageIds === pages;
    const undo = shown && isSamePages ? shown.undo : undoFn;
    if (shown) {
      pendingDeleteIds.current.delete(shown.id);
      undoCallbacks.current.delete(shown.id);
    }

    // The same id keeps the toast where it is: its words change in place and its countdown starts
    // again from full.
    const id = shown?.id ?? `${MOVE_UNDO_PREFIX}${crypto.randomUUID()}`;
    moveUndo.current = { id, pageIds: pages, undo };
    const toast = undoableToast(id, label, undo);
    setToastItems((prev) => {
      const isReplacing = shown !== null && prev.some((item) => item.id === shown.id);
      if (!isReplacing) return [...prev, toast];

      return prev.map((item) => (item.id === shown.id ? toast : item));
    });
  }

  function showNotice(label: string, durationMs?: number) {
    const id = `${NOTICE_PREFIX}${crypto.randomUUID()}`;
    setToastItems((prev) => [
      ...prev,
      { id, label, ...(durationMs !== undefined ? { duration: durationMs } : {}) },
    ]);
  }

  function showNoticeWithAction(label: string, action: ToastAction) {
    const id = `${NOTICE_PREFIX}${crypto.randomUUID()}`;
    function onClick() {
      action.onClick();
      removeToast(id);
    }

    setToastItems((prev) => [...prev, { action: { label: action.label, onClick }, id, label }]);
  }

  // Bridge module-level postNotice() calls (Tiptap extensions, Tauri drop handlers) into the toast
  // surface.
  useEffect(() => subscribeNotices(showNotice), []);

  // Cmd+Z fires the most recent undoable toast's action, skipped in a text input or contentEditable
  // so the editor's native undo keeps working. Gated on there being one, so the palette doesn't
  // offer an undo with nothing to act on.
  useKeyboardShortcut(
    "Mod+z",
    () => {
      const undoable = toastItems.filter(isUndoable);
      undoable[undoable.length - 1]?.action?.onClick();
    },
    {
      group: "Pages",
      label: "Undo delete",
      when: () => toastItems.some(isUndoable),
    }
  );

  const value: UndoDeleteContextValue = {
    handleToastDismiss,
    hiddenFolderIds,
    hiddenIds: hiddenPageIds,
    hiddenPageIds,
    requestDeleteFolder,
    requestDeletePage,
    requestDeletePages,
    requestMoveUndo,
    requestUndoableAction,
    showNotice,
    showNoticeWithAction,
    toastItems,
  };

  return <UndoDeleteContext.Provider value={value}>{children}</UndoDeleteContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useUndoDelete(): UndoDeleteContextValue {
  const ctx = useContext(UndoDeleteContext);
  if (!ctx) throw new Error("useUndoDelete must be used within <UndoDeleteProvider>");
  return ctx;
}
