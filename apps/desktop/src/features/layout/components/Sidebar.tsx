import { Settings } from "lucide-react";

import { FolderList } from "@/features/folders";
import { cn } from "@/lib/utils";
import { useUI } from "@/shared/context/UIContext";

import { useLeftNavToggle } from "../hooks/useLeftNavToggle";
import { TITLE_BAR_ROW, useWindowButtonsOverlay } from "../hooks/useWindowButtonsOverlay";
import { SidebarToggleButton } from "./SidebarToggleButton";

interface SidebarProps {
  width: number;
  onResizeStart: (e: React.MouseEvent) => void;
}

export function Sidebar({ onResizeStart, width }: SidebarProps) {
  const { setSettingsOpen } = useUI();
  const windowButtonsOverlay = useWindowButtonsOverlay();
  const showsToggle = useLeftNavToggle().host === "sidebar";

  return (
    <nav
      aria-label="Workspace navigation"
      className="group relative flex h-full shrink-0 flex-col overflow-hidden border-r border-border-hairline bg-sidebar"
      style={{ width }}
    >
      <div
        className={cn(TITLE_BAR_ROW, "flex shrink-0 items-center justify-end px-2")}
        data-tauri-drag-region={windowButtonsOverlay || undefined}
      >
        {showsToggle && <SidebarToggleButton />}
      </div>

      <div className="min-h-0 flex-1">
        <FolderList />
      </div>

      <div className="shrink-0 border-t border-border-subtle px-2 py-1.5">
        <button
          aria-label="Open settings"
          className="type-ui flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-muted-foreground transition-[background-color,color] duration-[120ms] ease-out hover:bg-surface-hover-fill hover:text-foreground"
          onClick={() => setSettingsOpen(true)}
        >
          <Settings className="h-3.5 w-3.5 shrink-0" />
          <span>Settings</span>
        </button>
      </div>

      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- pointer-only resize, kbd control deferred to the post-launch a11y backlog */}
      <div
        aria-label="Resize sidebar"
        aria-orientation="vertical"
        className="absolute top-0 right-0 h-full w-px cursor-col-resize border-r border-border-hairline transition-[width,background-color,border-color] duration-[var(--transition-fast)] hover:w-[3px] hover:border-r-0 hover:bg-border/40 data-[dragging]:w-[3px] data-[dragging]:border-r-0 data-[dragging]:bg-border/60"
        onMouseDown={onResizeStart}
        role="separator"
      />
    </nav>
  );
}
