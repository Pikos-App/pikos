// View picker shown only at md/sm, where the folder sidebar is hidden.

import { CalendarRange, Check, ChevronDown, FolderPlus, Inbox, Sun } from "lucide-react";
import { useState } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { FIELD_CLASS } from "@/shared/components/field";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_SLOT_CLASS,
  MENU_SEPARATOR_CLASS,
} from "@/shared/components/floatingPanel";
import { sidebarRowName } from "@/shared/components/sidebarRow";
import { usePages } from "@/shared/context/PagesContext";

import { useFolderList } from "../hooks/useFolderList";

export function FolderSwitcher() {
  const {
    activeViewId,
    folders,
    inboxCount,
    pageCountByFolder,
    setActiveViewId,
    todayCount,
    upcomingCount,
  } = useFolderList();
  const { createFolder } = usePages();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");

  const activeFolder = folders.find((f) => f.id === activeViewId);
  const activeLabel =
    activeViewId === "today"
      ? "Today"
      : activeViewId === "upcoming"
        ? "Upcoming"
        : activeViewId === "inbox"
          ? "Inbox"
          : (activeFolder?.name ?? "Pages");

  function handleSelect(id: string) {
    setActiveViewId(id);
    setOpen(false);
  }

  function resetCreate() {
    setCreating(false);
    setNewName("");
  }

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) resetCreate();
  }

  async function commitNewFolder() {
    const name = newName.trim();
    if (!name) {
      resetCreate();
      return;
    }
    const folder = await createFolder({ name });
    setActiveViewId(folder.id);
    resetCreate();
    setOpen(false);
  }

  return (
    <Popover onOpenChange={handleOpenChange} open={open}>
      <PopoverTrigger asChild>
        <button
          aria-label="Switch view"
          className="type-ui flex max-w-full min-w-0 items-center gap-1 rounded px-1 py-0.5 text-foreground transition-[background-color] duration-[var(--transition-fast)] hover:bg-surface-content-hover"
        >
          <span className="min-w-0 truncate">{activeLabel}</span>
          <ChevronDown className="shrink-0 text-text-tertiary" size={14} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-[4px]" sideOffset={6}>
        <Row
          badge={todayCount}
          icon={<Sun className="text-icon-today" />}
          isActive={activeViewId === "today"}
          label="Today"
          onSelect={() => handleSelect("today")}
        />
        <Row
          badge={upcomingCount}
          icon={<CalendarRange className="text-icon-upcoming" />}
          isActive={activeViewId === "upcoming"}
          label="Upcoming"
          onSelect={() => handleSelect("upcoming")}
        />
        <Row
          badge={inboxCount}
          icon={<Inbox className="text-icon-inbox" />}
          isActive={activeViewId === "inbox"}
          label="Inbox"
          onSelect={() => handleSelect("inbox")}
        />
        {folders.length > 0 && <div className={MENU_SEPARATOR_CLASS} role="separator" />}
        {folders.map((folder) => (
          <Row
            accessibleName={sidebarRowName(folder.name || "Untitled", pageCountByFolder[folder.id])}
            dot={folder.color ?? undefined}
            isActive={activeViewId === folder.id}
            key={folder.id}
            label={folder.name || "Untitled"}
            onSelect={() => handleSelect(folder.id)}
          />
        ))}
        <div className={MENU_SEPARATOR_CLASS} role="separator" />
        {creating ? (
          <div className="px-2 py-1.5">
            <input
              autoFocus
              className={cn(FIELD_CLASS, "w-full")}
              onBlur={() => void commitNewFolder()}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void commitNewFolder();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  resetCreate();
                }
              }}
              placeholder="Folder name"
              value={newName}
            />
          </div>
        ) : (
          <Row
            icon={<FolderPlus />}
            isActive={false}
            label="New folder"
            onSelect={() => setCreating(true)}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

interface RowProps {
  /** A folder's name with its count, which it says but doesn't show (`sidebarRowName`). */
  accessibleName?: string;
  badge?: number;
  dot?: string | undefined;
  icon?: React.ReactNode;
  isActive: boolean;
  label: string;
  onSelect: () => void;
}

function Row({ accessibleName, badge, dot, icon, isActive, label, onSelect }: RowProps) {
  return (
    <button
      aria-current={isActive ? "true" : undefined}
      aria-label={accessibleName}
      className={cn(MENU_ITEM_CLASS, "hover:bg-accent")}
      onClick={onSelect}
    >
      {icon}
      {dot !== undefined && (
        <span className={MENU_ITEM_SLOT_CLASS}>
          <span
            className="color-dot h-2 w-2 rounded-full"
            style={{ backgroundColor: dot || "hsl(var(--muted-foreground) / 0.4)" }}
          />
        </span>
      )}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge !== undefined && badge > 0 && (
        <span className="type-ui-sm text-subtle tabular-nums">{badge > 99 ? "99+" : badge}</span>
      )}
      {isActive && <Check aria-hidden className="size-[14px] text-muted-foreground" />}
    </button>
  );
}
