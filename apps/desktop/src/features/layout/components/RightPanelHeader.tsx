import { Calendar, FileText } from "lucide-react";
import type { ReactNode } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { KeyboardShortcut } from "@/shared/components/KeyboardShortcut";
import { SEGMENT_TRACK_CLASS, segmentClass } from "@/shared/components/segmented";
import { useUI } from "@/shared/context/UIContext";
import {
  useWindowButtonsOverlay,
  WINDOW_BUTTONS_INSET,
} from "@/shared/hooks/useWindowButtonsOverlay";

import { useLeftNavToggle } from "../hooks/useLeftNavToggle";
import { SidebarToggleButton } from "./SidebarToggleButton";

interface RightPanelHeaderProps {
  children?: ReactNode;
  /** Sits just before the Page/Calendar control, the toolbar's primary group. */
  actions?: ReactNode;
  /** Sits after the control, at the trailing end, in a slot held open when there is none. */
  more?: ReactNode;
}

const SEGMENT_WIDTH_CLASS = "w-[calc(1.75rem*var(--ui-text-scale,1))]";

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

      <div aria-label="Show" className={SEGMENT_TRACK_CLASS} role="group">
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label="Show page"
              aria-pressed={ui.rightPanel === "editor"}
              className={cn(segmentClass(ui.rightPanel === "editor"), SEGMENT_WIDTH_CLASS)}
              onClick={() => ui.setRightPanel("editor")}
              type="button"
            >
              <FileText size={16} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span className="inline-flex items-center gap-1.5">
              Show page <KeyboardShortcut shortcut="mod+shift+c" />
            </span>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label="Show calendar"
              aria-pressed={ui.rightPanel === "calendar"}
              className={cn(segmentClass(ui.rightPanel === "calendar"), SEGMENT_WIDTH_CLASS)}
              onClick={() => ui.setRightPanel("calendar")}
              type="button"
            >
              <Calendar size={16} />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span className="inline-flex items-center gap-1.5">
              Show calendar <KeyboardShortcut shortcut="mod+shift+c" />
            </span>
          </TooltipContent>
        </Tooltip>
      </div>

      {/* Keeps its width when a view has no More, so the switcher sits still between views. */}
      <div className="ui-control flex shrink-0 items-center justify-center">{more}</div>
    </div>
  );
}
