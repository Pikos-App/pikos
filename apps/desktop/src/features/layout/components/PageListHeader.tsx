// Sort is hidden on the date-grouped views (Today, Upcoming) — their order comes
// from the sections they render, not from a user choice.

import type { Folder, SortMode } from "@pikos/core";
import { isDateGroupedView } from "@pikos/core";
import {
  ArrowUpDown,
  CalendarDays,
  CaseSensitive,
  Flag,
  GripVertical,
  Plus,
  Search,
} from "lucide-react";
import type React from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FolderSwitcher } from "@/features/folders";
import { cn } from "@/lib/utils";
import { IconToolbar } from "@/shared/components/IconToolbar";
import { MenuItemCheck } from "@/shared/components/MenuItemCheck";
import { ICON_BUTTON_CLASS, TooltipIconButton } from "@/shared/components/TooltipIconButton";
import {
  TITLE_BAR_ROW,
  useWindowButtonsOverlay,
  WINDOW_BUTTONS_INSET,
} from "@/shared/hooks/useWindowButtonsOverlay";

import { useLeftNavToggle } from "../hooks/useLeftNavToggle";
import { SidebarToggleButton } from "./SidebarToggleButton";

interface PageListHeaderProps {
  activeViewId: string;
  folders: Folder[];
  /** The list's view title has scrolled out of sight, so the header names the view instead. */
  isTitleScrolledAway: boolean;
  sidebarHidden: boolean;
  sortMode: SortMode;
  setSortMode: (viewId: string, mode: SortMode) => void;
  openSortMenu: string | null;
  setOpenSortMenu: (id: string | null) => void;
  onOpenDialog: (dialog: "search" | "quick-add") => void;
}

/** Manual leads, as on the phone. */
const SORT_OPTIONS: { value: SortMode; label: string; icon: React.ReactNode }[] = [
  { icon: <GripVertical />, label: "Manual", value: "manual" },
  { icon: <CalendarDays />, label: "Date", value: "date" },
  { icon: <CaseSensitive />, label: "Title", value: "title" },
  { icon: <Flag />, label: "Priority", value: "priority" },
];

/** The sort button's tooltip and name: how the list is sorted now, in the menu's words. */
function sortButtonName(sortMode: SortMode): string {
  if (sortMode === "manual") return "Sort manually";

  const option = SORT_OPTIONS.find((o) => o.value === sortMode);
  return `Sort by ${(option?.label ?? sortMode).toLowerCase()}`;
}

function viewName(activeViewId: string, folders: Folder[]): string {
  if (activeViewId === "today") return "Today";
  if (activeViewId === "upcoming") return "Upcoming";
  if (activeViewId === "inbox") return "Inbox";
  const folder = folders.find((f) => f.id === activeViewId);
  if (!folder) return "Pages";

  return folder.name || "Untitled";
}

export function PageListHeader({
  activeViewId,
  folders,
  isTitleScrolledAway,
  onOpenDialog,
  openSortMenu,
  setOpenSortMenu,
  setSortMode,
  sidebarHidden,
  sortMode,
}: PageListHeaderProps) {
  const windowButtonsOverlay = useWindowButtonsOverlay();
  const clearsWindowButtons = windowButtonsOverlay && sidebarHidden;
  const showsToggle = useLeftNavToggle().host === "pageList";

  return (
    <div
      className={cn(
        TITLE_BAR_ROW,
        "flex shrink-0 items-center justify-between gap-2 border-b px-3",
        // With the title in view the header and the list read as one surface.
        isTitleScrolledAway ? "border-border-hairline" : "border-transparent",
        clearsWindowButtons && WINDOW_BUTTONS_INSET
      )}
      data-tauri-drag-region={windowButtonsOverlay || undefined}
    >
      <div
        className="flex min-w-0 items-center gap-1"
        data-tauri-drag-region={windowButtonsOverlay || undefined}
      >
        {showsToggle && <SidebarToggleButton />}
        {sidebarHidden ? (
          <FolderSwitcher />
        ) : (
          isTitleScrolledAway && (
            // As Mail names its mailbox. It fades in, so the header doesn't jump.
            <span
              className="type-ui min-w-0 truncate font-semibold! text-foreground [transition:opacity_var(--motion-base)_var(--ease-out)] starting:opacity-0"
              data-tauri-drag-region={windowButtonsOverlay || undefined}
            >
              {viewName(activeViewId, folders)}
            </span>
          )
        )}
      </div>
      <IconToolbar aria-label="Page actions" className="flex items-center gap-0.5">
        <TooltipIconButton
          icon={<Search size={16} />}
          label="Search"
          onClick={() => onOpenDialog("search")}
          shortcut="mod+k"
          tabIndex={0}
        />
        {!isDateGroupedView(activeViewId) && (
          <DropdownMenu
            onOpenChange={(open) => setOpenSortMenu(open ? "page-sort" : null)}
            open={openSortMenu === "page-sort"}
          >
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <button
                    aria-label={sortButtonName(sortMode)}
                    className={ICON_BUTTON_CLASS}
                    tabIndex={0}
                  >
                    <ArrowUpDown size={16} />
                  </button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="bottom">{sortButtonName(sortMode)}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="min-w-40">
              {SORT_OPTIONS.map(({ icon, label, value }) => (
                <DropdownMenuItem
                  aria-checked={sortMode === value}
                  key={value}
                  onSelect={() => setSortMode(activeViewId, value)}
                  role="menuitemradio"
                >
                  <MenuItemCheck checked={sortMode === value} />
                  {icon}
                  {label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {/* External-calendar folders are read-only mirrors (placement lock), so no New Page affordance. */}
        {!folders.find((f) => f.id === activeViewId)?.isExternalCalendar && (
          <TooltipIconButton
            icon={<Plus size={16} />}
            label="New page"
            onClick={() => onOpenDialog("quick-add")}
            shortcut="mod+n"
            tabIndex={isDateGroupedView(activeViewId) ? 0 : -1}
          />
        )}
      </IconToolbar>
    </div>
  );
}

export { viewName };
