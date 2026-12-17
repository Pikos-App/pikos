// Sort is hidden on the date-grouped views (Today, Upcoming) — their order comes
// from the sections they render, not from a user choice.

import type { Folder, SortMode } from "@pikos/core";
import { isDateGroupedView } from "@pikos/core";
import {
  ArrowUpDown,
  CalendarDays,
  CaseSensitive,
  Check,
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
import { TooltipIconButton } from "@/shared/components/TooltipIconButton";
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
  { icon: <GripVertical size={13} />, label: "Manual", value: "manual" },
  { icon: <CalendarDays size={13} />, label: "Date", value: "date" },
  { icon: <CaseSensitive size={13} />, label: "Title", value: "title" },
  { icon: <Flag size={13} />, label: "Priority", value: "priority" },
];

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
        // The rule shows only once the list's title has scrolled under the header, as in Mail;
        // with the title in view the header and the list read as one surface, like the page's.
        isTitleScrolledAway ? "border-border" : "border-transparent",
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
            <span
              className="type-ui min-w-0 truncate font-semibold! text-foreground"
              data-tauri-drag-region={windowButtonsOverlay || undefined}
            >
              {viewName(activeViewId, folders)}
            </span>
          )
        )}
      </div>
      <IconToolbar aria-label="Page actions" className="flex items-center gap-0.5">
        <TooltipIconButton
          icon={<Search size={13} />}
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
                    aria-label={`Sort: ${sortMode}`}
                    className="rounded p-1 text-text-tertiary transition-[background-color,color] duration-[var(--transition-fast)] hover:bg-surface-content-hover hover:text-text-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    tabIndex={0}
                  >
                    <ArrowUpDown size={13} />
                  </button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent side="bottom">Sort: {sortMode}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end" className="w-40">
              {SORT_OPTIONS.map(({ icon, label, value }) => (
                <DropdownMenuItem
                  className="gap-2"
                  key={value}
                  onSelect={() => setSortMode(activeViewId, value)}
                >
                  {icon}
                  {label}
                  {sortMode === value && (
                    <Check
                      aria-hidden
                      className="ml-auto shrink-0 text-foreground"
                      size={12}
                      strokeWidth={2.5}
                    />
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {/* External-calendar folders are read-only mirrors (placement lock), so no New Page affordance. */}
        {!folders.find((f) => f.id === activeViewId)?.isExternalCalendar && (
          <TooltipIconButton
            icon={<Plus size={15} />}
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
