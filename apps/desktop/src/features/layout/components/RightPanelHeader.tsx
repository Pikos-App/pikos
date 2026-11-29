import { Calendar, FileText } from "lucide-react";
import type { ReactNode } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { KeyboardShortcut } from "@/shared/components/KeyboardShortcut";
import { useUI } from "@/shared/context/UIContext";

import { useLeftNavToggle } from "../hooks/useLeftNavToggle";
import { useWindowButtonsOverlay, WINDOW_BUTTONS_INSET } from "../hooks/useWindowButtonsOverlay";
import { SidebarToggleButton } from "./SidebarToggleButton";

interface RightPanelHeaderProps {
  children?: ReactNode;
  /** Sits just before the Page/Calendar control, the toolbar's primary group. */
  actions?: ReactNode;
  /** Sits after the control, at the trailing end. */
  more?: ReactNode;
}

const SEGMENT_CLASS =
  "flex h-[calc(1.5rem*var(--ui-text-scale,1))] w-[calc(1.75rem*var(--ui-text-scale,1))] items-center justify-center rounded-[5px] transition-[background-color,color] duration-[var(--transition-fast)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";

export function RightPanelHeader({ actions, children, more }: RightPanelHeaderProps) {
  const ui = useUI();
  const isLeftmostPane = useLeftNavToggle().host === "rightPanel";
  const windowButtonsOverlay = useWindowButtonsOverlay();
  const clearsWindowButtons = windowButtonsOverlay && isLeftmostPane;

  return (
    <div
      className={cn(
        "flex h-[calc(52px*var(--ui-text-scale,1))] shrink-0 items-center gap-2 border-border pr-3 pl-2",
        clearsWindowButtons && WINDOW_BUTTONS_INSET
      )}
      data-tauri-drag-region={windowButtonsOverlay || undefined}
    >
      {isLeftmostPane && <SidebarToggleButton />}

      <div
        className="flex min-w-0 flex-1 items-center gap-1"
        data-tauri-drag-region={windowButtonsOverlay || undefined}
      >
        {children}
      </div>

      {actions}

      <div
        aria-label="Show"
        className="flex items-center rounded-[7px] bg-surface-chip p-0.5"
        role="group"
      >
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label="Editor view"
              aria-pressed={ui.rightPanel === "editor"}
              className={cn(
                SEGMENT_CLASS,
                ui.rightPanel === "editor"
                  ? "bg-surface-popover text-text-primary shadow-[var(--shadow-app-sm)]"
                  : "text-text-tertiary hover:text-text-secondary"
              )}
              onClick={() => ui.setRightPanel("editor")}
              type="button"
            >
              <FileText size={14} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span className="inline-flex items-center gap-1.5">
              Page <KeyboardShortcut shortcut="mod+shift+c" />
            </span>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label="Calendar view"
              aria-pressed={ui.rightPanel === "calendar"}
              className={cn(
                SEGMENT_CLASS,
                ui.rightPanel === "calendar"
                  ? "bg-surface-popover text-text-primary shadow-[var(--shadow-app-sm)]"
                  : "text-text-tertiary hover:text-text-secondary"
              )}
              onClick={() => ui.setRightPanel("calendar")}
              type="button"
            >
              <Calendar size={14} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span className="inline-flex items-center gap-1.5">
              Calendar <KeyboardShortcut shortcut="mod+shift+c" />
            </span>
          </TooltipContent>
        </Tooltip>
      </div>

      {more}
    </div>
  );
}
