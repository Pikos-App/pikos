import { arrayMove } from "@dnd-kit/sortable";
import type { Folder } from "@pikos/core";
import { emojiAwareCompare, isSmartViewId } from "@pikos/core";
import { useState } from "react";

import { usePages } from "@/shared/context/PagesContext";
import { useUI } from "@/shared/context/UIContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useCachedCounts } from "@/shared/viewCache/useCachedCounts";

export type FolderSortOrder = "manual" | "alphabetical" | "page-count";

/**
 * Every folder's order after `id` swaps places with its neighbour in the sidebar, or null at
 * either end. The neighbour is the next folder shown, so one hidden while its delete can still
 * be undone, or a calendar's, is stepped over rather than costing a press that moves nothing.
 */
export function stepFolderOrder(
  allIds: string[],
  shownIds: string[],
  id: string,
  step: -1 | 1
): string[] | null {
  const neighbour = shownIds[shownIds.indexOf(id) + step];
  const isAtEnd = !shownIds.includes(id) || neighbour === undefined;
  if (isAtEnd) return null;

  return arrayMove(allIds, allIds.indexOf(id), allIds.indexOf(neighbour));
}

export interface FolderListState {
  folders: Folder[];
  externalFolders: Folder[];
  pageCountByFolder: Record<string, number>;
  activeViewId: string;
  setActiveViewId: (id: string) => void;
  renamingId: string | null;
  setRenamingId: (id: string | null) => void;
  todayCount: number;
  upcomingCount: number;
  inboxCount: number;
  sortOrder: FolderSortOrder;
  setSortOrder: (order: FolderSortOrder) => void;
  handleCreateFolder: () => Promise<void>;
  handleRenameCommit: (id: string, name: string) => void;
  handleDeleteRequest: (folder: Folder) => void;
  handleColorChange: (id: string, color: string) => void;
  /** Null where the folder can't go that way: an automatic sort, or the sidebar's end. */
  folderStep: (id: string, step: -1 | 1) => (() => void) | null;
}

export function useFolderList(): FolderListState {
  const { createFolder, folders, reorderFolders, updateFolder } = usePages();
  const { hiddenFolderIds, requestDeleteFolder } = useUndoDelete();
  const { activeViewId, setActiveViewId } = useUI();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [sortOrder, setSortOrder] = useState<FolderSortOrder>("manual");
  const counted = useCachedCounts();

  const visibleFolders = folders.filter((f) => !hiddenFolderIds.has(f.id));

  const isFolderView = !isSmartViewId(activeViewId);
  if (isFolderView && !visibleFolders.some((f) => f.id === activeViewId)) {
    setActiveViewId("inbox");
  }

  const pageCountByFolder: Record<string, number> = {};
  for (const folder of visibleFolders)
    pageCountByFolder[folder.id] = counted?.folders[folder.id] ?? 0;
  const todayCount = counted?.today ?? 0;
  const upcomingCount = counted?.upcoming ?? 0;
  const inboxCount = counted?.inbox ?? 0;

  // "manual" uses the workspace array order as-is: reorderFolders keeps it correct optimistically,
  // and sorting by sortOrder would revert it, since only the DB write updates that field.
  const sortedFolders =
    sortOrder === "manual"
      ? visibleFolders
      : [...visibleFolders].sort((a, b) => {
          if (sortOrder === "alphabetical") return emojiAwareCompare(a.name, b.name);
          return (pageCountByFolder[b.id] ?? 0) - (pageCountByFolder[a.id] ?? 0);
        });

  // Split here (not just in the component) so external folders are also excluded
  // from the reorder/drop sortable context.
  const userFolders = sortedFolders.filter((f) => !f.isExternalCalendar);
  const externalFolders = sortedFolders.filter((f) => f.isExternalCalendar);

  async function handleCreateFolder() {
    const folder = await createFolder({ name: "" });
    setRenamingId(folder.id);
    setActiveViewId(folder.id);
  }

  function handleRenameCommit(id: string, name: string) {
    void updateFolder(id, { name: name || "Untitled" });
    setRenamingId(null);
  }

  function handleDeleteRequest(folder: Folder) {
    const pageCount = counted?.folders[folder.id] ?? 0;
    if (activeViewId === folder.id) setActiveViewId("inbox");
    requestDeleteFolder(folder, pageCount);
  }

  function handleColorChange(id: string, color: string) {
    void updateFolder(id, { color });
  }

  function folderStep(id: string, step: -1 | 1): (() => void) | null {
    if (sortOrder !== "manual") return null;

    const order = stepFolderOrder(
      folders.map((f) => f.id),
      userFolders.map((f) => f.id),
      id,
      step
    );
    return order && (() => void reorderFolders(order));
  }

  return {
    activeViewId,
    externalFolders,
    folders: userFolders,
    folderStep,
    handleColorChange,
    handleCreateFolder,
    handleDeleteRequest,
    handleRenameCommit,
    inboxCount,
    pageCountByFolder,
    renamingId,
    setActiveViewId,
    setRenamingId,
    setSortOrder,
    sortOrder,
    todayCount,
    upcomingCount,
  };
}
