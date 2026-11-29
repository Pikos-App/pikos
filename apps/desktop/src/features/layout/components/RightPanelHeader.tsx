import { shouldOverlayPageList } from "@pikos/core";
import { Calendar, FileText, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import type { ReactNode } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { KeyboardShortcut } from "@/shared/components/KeyboardShortcut";
import { TooltipIconButton } from "@/shared/components/TooltipIconButton";
import { useUI } from "@/shared/context/UIContext";
import { useLayoutMode } from "@/shared/hooks/useLayoutMode";

import { useLeftNavToggle } from "../hooks/useLeftNavToggle";
import { useWindowButtonsOverlay, WINDOW_BUTTONS_INSET } from "../hooks/useWindowButtonsOverlay";

interface RightPanelHeaderProps {
  children?: ReactNode;
}

export function RightPanelHeader({ children }: RightPanelHeaderProps) {
  const ui = useUI();
  const leftNav = useLeftNavToggle();
  const windowButtonsOverlay = useWindowButtonsOverlay();
  const pageListOverlay = shouldOverlayPageList(useLayoutMode());
  const isLeftmostPane = ui.sidebarCollapsed || ui.focusZen || pageListOverlay;
  const clearsWindowButtons = windowButtonsOverlay && isLeftmostPane;

  return (
    <div
      className={cn(
        "flex h-[calc(3rem*var(--ui-text-scale,1))] shrink-0 items-center gap-2 border-border pr-3 pl-2",
        clearsWindowButtons && WINDOW_BUTTONS_INSET
      )}
      data-tauri-drag-region={windowButtonsOverlay || undefined}
    >
      <TooltipIconButton
        className="text-text-tertiary/50"
        icon={leftNav.isOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
        label={leftNav.isOpen ? "Collapse sidebar" : "Expand sidebar"}
        onClick={leftNav.toggle}
        shortcut="mod+\"
      />

      <div
        className="flex min-w-0 flex-1 items-center gap-1"
        data-tauri-drag-region={windowButtonsOverlay || undefined}
      >
        {children}
      </div>

      <div className="flex items-center gap-0.5 rounded-md border border-border/50 bg-background">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label="Editor view"
              aria-pressed={ui.rightPanel === "editor"}
              className={cn(
                "ui-control flex items-center justify-center rounded-md transition-[background-color,color] duration-[var(--transition-fast)]",
                ui.rightPanel === "editor"
                  ? "bg-surface-active text-text-secondary"
                  : "text-text-tertiary/50 hover:bg-surface-hover hover:text-text-secondary"
              )}
              onClick={() => ui.setRightPanel("editor")}
            >
              <FileText size={16} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span className="inline-flex items-center gap-1.5">
              Editor <KeyboardShortcut shortcut="mod+shift+c" />
            </span>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label="Calendar view"
              aria-pressed={ui.rightPanel === "calendar"}
              className={cn(
                "ui-control flex items-center justify-center rounded-md transition-[background-color,color] duration-[var(--transition-fast)]",
                ui.rightPanel === "calendar"
                  ? "bg-surface-active text-text-secondary"
                  : "text-text-tertiary/50 hover:bg-surface-hover hover:text-text-secondary"
              )}
              onClick={() => ui.setRightPanel("calendar")}
            >
              <Calendar size={16} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span className="inline-flex items-center gap-1.5">
              Calendar <KeyboardShortcut shortcut="mod+shift+c" />
            </span>
          </TooltipContent>
        </Tooltip>
      </div>
    </div>
  );
}
