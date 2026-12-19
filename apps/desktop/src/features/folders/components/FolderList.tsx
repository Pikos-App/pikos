import { useDndMonitor, useDroppable } from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { shouldHideSidebar } from "@pikos/core";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowUpDown,
  CalendarRange,
  ChevronRight,
  FolderPlus,
  GripVertical,
  Hash,
  Inbox,
  Plus,
  Sun,
  Text,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ComponentType, ReactNode } from "react";
import type React from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { IconToolbar } from "@/shared/components/IconToolbar";
import { InsertionLine } from "@/shared/components/InsertionLine";
import { MenuItemCheck } from "@/shared/components/MenuItemCheck";
import { SidebarIconSlot } from "@/shared/components/SidebarListItem";
import {
  SIDEBAR_ENTRY_BOX,
  SIDEBAR_ROW_HEIGHT,
  sidebarRowStyle,
} from "@/shared/components/sidebarRow";
import { ICON_BUTTON_CLASS, TooltipIconButton } from "@/shared/components/TooltipIconButton";
import { STORAGE_KEYS } from "@/shared/constants/storage";
import { useInterfaceSettings } from "@/shared/context/InterfaceSettingsContext";
import { useUI } from "@/shared/context/UIContext";
import { useInsertionLine } from "@/shared/hooks/useInsertionLine";
import { useLayoutMode } from "@/shared/hooks/useLayoutMode";
import { useLocalStorage } from "@/shared/hooks/useLocalStorage";
import { registerScreenMenu } from "@/shared/menu/screenMenu";

import { useCalendarAccountGroups } from "../hooks/useCalendarAccountGroups";
import { useFolderList } from "../hooks/useFolderList";
import type { FolderSortOrder } from "../hooks/useFolderList";
import { ExternalCalendarItem } from "./ExternalCalendarItem";
import { FolderItem } from "./FolderItem";
import { SmartViewEntry } from "./SmartViewEntry";

const SIDEBAR_SECTION_LABEL = "text-xs font-semibold text-subtle";

/** A sidebar section's title row: its label on the rows' text edge, whether or not it folds. */
const SIDEBAR_SECTION_HEADER =
  "mt-4 mb-1 flex items-center pr-1 pl-[calc(8px*var(--ui-text-scale,1))]";

/** The Trash row's right-click menu, which belongs to the trash and so comes in from the shell. */
type TrashEntryMenu = ComponentType<{ children: ReactNode }>;

function PlainEntry({ children }: { children: ReactNode }) {
  return children;
}

export function FolderList({ TrashMenu = PlainEntry }: { TrashMenu?: TrashEntryMenu }) {
  const scrollElementRef = useRef<HTMLDivElement | null>(null);
  const {
    activeViewId,
    externalFolders,
    folders,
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
  } = useFolderList();
  const calendarGroups = useCalendarAccountGroups(externalFolders);
  const { openSortMenu, setOpenSortMenu, setSidebarCollapsed } = useUI();
  const sidebarHidden = shouldHideSidebar(useLayoutMode());

  // A narrow window draws no sidebar to name the folder in, so the menu's New Folder waits for one.
  const newFolderRef = useRef(() => {});
  newFolderRef.current = () => {
    if (sidebarHidden) return;

    setSidebarCollapsed(false);
    void handleCreateFolder();
  };
  useEffect(() => registerScreenMenu("new_folder", () => newFolderRef.current()), []);
  const { density } = useInterfaceSettings();
  const folderRowHeight = SIDEBAR_ROW_HEIGHT[density];
  const [calendarsCollapsed, setCalendarsCollapsed] = useLocalStorage(
    STORAGE_KEYS.calendarsCollapsed,
    false
  );

  const SORT_OPTIONS: { value: FolderSortOrder; label: string; icon: React.ReactNode }[] = [
    { icon: <GripVertical />, label: "Manual", value: "manual" },
    { icon: <Text />, label: "Alphabetical", value: "alphabetical" },
    { icon: <Hash />, label: "Page count", value: "page-count" },
  ];

  const folderIds = folders.map((f) => f.id);
  const insertBeforeId = useInsertionLine(folderIds);

  const { setNodeRef: inboxDropRef } = useDroppable({
    data: { folderId: null, type: "folder" },
    id: "inbox-drop",
  });
  const { setNodeRef: todayDropRef } = useDroppable({
    data: { type: "view-today" },
    id: "today-drop",
  });
  const [isPageOverInbox, setIsPageOverInbox] = useState(false);
  const [isPageOverToday, setIsPageOverToday] = useState(false);
  useDndMonitor({
    onDragCancel() {
      setIsPageOverInbox(false);
      setIsPageOverToday(false);
    },
    onDragEnd() {
      setIsPageOverInbox(false);
      setIsPageOverToday(false);
    },
    onDragOver({ active, over }) {
      const isPage = active.data.current?.["type"] === "page";
      setIsPageOverInbox(isPage && over?.id === "inbox-drop");
      setIsPageOverToday(isPage && over?.id === "today-drop");
    },
  });

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual + React Compiler known issue
  const virtualizer = useVirtualizer({
    count: folders.length,
    estimateSize: () => folderRowHeight,
    getItemKey: (index) => folders[index]?.id ?? String(index),
    getScrollElement: () => scrollElementRef.current,
    overscan: 10,
  });

  return (
    <div aria-label="Views and folders" className="flex h-full flex-col" role="group">
      <div className="flex shrink-0 flex-col gap-0.5 px-1 pt-2">
        <SmartViewEntry
          badge={todayCount}
          dragRef={todayDropRef}
          icon={<Sun className="text-icon-today" size={16} />}
          id="nav-today"
          isActive={activeViewId === "today"}
          isDragOver={isPageOverToday}
          label="Today"
          onSelect={() => setActiveViewId("today")}
        />
        {/* Between Today and Inbox: the three read as one horizon — what is on
            me now, what is coming, what is unplaced. Not a drop target, because
            "upcoming" is a range of days, not a date a dropped page could take. */}
        <SmartViewEntry
          badge={upcomingCount}
          icon={<CalendarRange className="text-icon-upcoming" size={16} />}
          id="nav-upcoming"
          isActive={activeViewId === "upcoming"}
          label="Upcoming"
          onSelect={() => setActiveViewId("upcoming")}
        />
        <SmartViewEntry
          badge={inboxCount}
          dragRef={inboxDropRef}
          icon={<Inbox className="text-icon-inbox" size={16} />}
          id="nav-inbox"
          isActive={activeViewId === "inbox"}
          isDragOver={isPageOverInbox}
          label="Inbox"
          onSelect={() => setActiveViewId("inbox")}
        />

        <div className={cn(SIDEBAR_SECTION_HEADER, "justify-between")}>
          <span className={SIDEBAR_SECTION_LABEL}>Folders</span>
          <IconToolbar
            aria-label="Folder actions"
            className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
          >
            <DropdownMenu
              onOpenChange={(open) => setOpenSortMenu(open ? "folder-sort" : null)}
              open={openSortMenu === "folder-sort"}
            >
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <button aria-label="Sort folders" className={ICON_BUTTON_CLASS} tabIndex={-1}>
                      <ArrowUpDown size={16} />
                    </button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="right">Sort folders</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end" className="min-w-40">
                {SORT_OPTIONS.map((opt) => (
                  <DropdownMenuItem
                    aria-checked={sortOrder === opt.value}
                    data-active={sortOrder === opt.value}
                    key={opt.value}
                    onSelect={() => setSortOrder(opt.value)}
                    role="menuitemradio"
                  >
                    <MenuItemCheck checked={sortOrder === opt.value} />
                    {opt.icon}
                    {opt.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <TooltipIconButton
              icon={<Plus size={16} />}
              label="New folder"
              onClick={() => void handleCreateFolder()}
              side="right"
              tabIndex={-1}
            />
          </IconToolbar>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2" ref={scrollElementRef}>
        <SortableContext items={folderIds} strategy={() => null}>
          <div
            style={{
              height: virtualizer.getTotalSize(),
              position: "relative",
              width: "100%",
            }}
          >
            {virtualizer.getVirtualItems().map((virtualItem) => {
              const folder = folders[virtualItem.index];
              if (!folder) return null;
              return (
                <div
                  data-index={virtualItem.index}
                  key={virtualItem.key}
                  ref={virtualizer.measureElement}
                  style={{
                    left: 0,
                    position: "absolute",
                    top: 0,
                    transform: `translateY(${virtualItem.start}px)`,
                    width: "100%",
                  }}
                >
                  <div className="relative">
                    {insertBeforeId === folder.id && (
                      <div className="absolute top-0 right-0 left-0 z-10 -translate-y-1/2">
                        <InsertionLine />
                      </div>
                    )}
                    <FolderItem
                      folder={folder}
                      isActive={activeViewId === folder.id}
                      isRenaming={renamingId === folder.id}
                      onColorChange={(color) => handleColorChange(folder.id, color)}
                      onDelete={() => handleDeleteRequest(folder)}
                      onMoveDown={folderStep(folder.id, 1) ?? undefined}
                      onMoveUp={folderStep(folder.id, -1) ?? undefined}
                      onRenameCancel={() => setRenamingId(null)}
                      onRenameCommit={(name) => handleRenameCommit(folder.id, name)}
                      onRenameStart={() => setRenamingId(folder.id)}
                      onSelect={() => setActiveViewId(folder.id)}
                      pageCount={pageCountByFolder[folder.id] ?? 0}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          {insertBeforeId === null && <InsertionLine />}
        </SortableContext>

        {folders.length === 0 && (
          <button
            className={cn(
              SIDEBAR_ENTRY_BOX,
              "w-full text-left text-muted-foreground transition-[background-color,color] select-none hover:bg-surface-hover-fill hover:text-foreground"
            )}
            onClick={() => void handleCreateFolder()}
            style={sidebarRowStyle(density)}
          >
            <SidebarIconSlot>
              <FolderPlus size={16} />
            </SidebarIconSlot>
            New folder
          </button>
        )}

        {externalFolders.length > 0 && (
          <div className="flex flex-col gap-0.5">
            <button
              aria-expanded={!calendarsCollapsed}
              className={cn(SIDEBAR_SECTION_HEADER, "gap-1 text-left")}
              onClick={() => setCalendarsCollapsed((c) => !c)}
            >
              <span className={SIDEBAR_SECTION_LABEL}>Calendars</span>
              <ChevronRight
                aria-hidden
                className={cn(
                  "shrink-0 text-text-tertiary transition-transform",
                  !calendarsCollapsed && "rotate-90"
                )}
                size={14}
              />
            </button>
            {!calendarsCollapsed &&
              calendarGroups.map((group) => {
                const grouped = calendarGroups.length > 1;
                const accountName = grouped ? group.accountName : null;
                // A lone group keeps one key, so its rows survive the account read
                // moving every folder out of the unlinked group.
                const groupKey = grouped ? (group.accountId ?? "unlinked") : "calendars";
                return (
                  <div
                    aria-label={accountName ?? undefined}
                    className="flex flex-col gap-0.5"
                    key={groupKey}
                    role={accountName ? "group" : undefined}
                  >
                    {accountName && (
                      <span className="type-ui-sm truncate px-2 pt-1 text-subtle">
                        {accountName}
                      </span>
                    )}
                    {group.folders.map((folder) => (
                      <ExternalCalendarItem
                        folder={folder}
                        isActive={activeViewId === folder.id}
                        key={folder.id}
                        onColorChange={(color) => handleColorChange(folder.id, color)}
                        onSelect={() => setActiveViewId(folder.id)}
                        pageCount={pageCountByFolder[folder.id] ?? 0}
                      />
                    ))}
                  </div>
                );
              })}
          </div>
        )}
      </div>

      {/* At the foot, beside Settings. It reads as a smart view but isn't somewhere pages live or can
          be dropped, so it stays out of the scrolling list. */}
      <div className="shrink-0 px-1 pt-2">
        <TrashMenu>
          <SmartViewEntry
            icon={<Trash2 size={16} />}
            id="nav-trash"
            isActive={activeViewId === "trash"}
            label="Trash"
            onSelect={() => setActiveViewId("trash")}
          />
        </TrashMenu>
      </div>
    </div>
  );
}
