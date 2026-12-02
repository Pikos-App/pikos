import {
  Bell,
  Calendar,
  CalendarClock,
  Cloud,
  Code2,
  Database,
  Keyboard,
  Settings,
  X,
} from "lucide-react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { KeyboardShortcut } from "@/shared/components/KeyboardShortcut";
import type { SettingsSection } from "@/shared/context/UIContext";
import {
  TITLE_BAR_ROW,
  useWindowButtonsOverlay,
  WINDOW_BUTTONS_INSET,
} from "@/shared/hooks/useWindowButtonsOverlay";

const NAV_ITEMS: { id: SettingsSection; label: string; icon: React.ElementType }[] = [
  { icon: Settings, id: "general", label: "General" },
  { icon: Calendar, id: "calendar", label: "Calendar" },
  { icon: Bell, id: "notifications", label: "Reminders" },
  { icon: CalendarClock, id: "calendar-sync", label: "Calendar accounts" },
  ...(__PIKOS_ICLOUD_SYNC__ ? [{ icon: Cloud, id: "icloud" as const, label: "iCloud" }] : []),
  { icon: Database, id: "data", label: "Your data" },
  { icon: Keyboard, id: "shortcuts", label: "Shortcuts" },
  ...(import.meta.env.DEV ? [{ icon: Code2, id: "developer" as const, label: "Developer" }] : []),
];

interface SettingsNavProps {
  active: SettingsSection;
  /** While a flow holds the content pane, as an import does, another section couldn't show. */
  isLocked: boolean;
  onNavigate: (section: SettingsSection) => void;
  onClose: () => void;
}

export function SettingsNav({ active, isLocked, onClose, onNavigate }: SettingsNavProps) {
  // Settings covers the whole window, so on the Mac its header row is the title bar: it drags
  // the window and clears the window buttons, as the leftmost pane's header does.
  const windowButtonsOverlay = useWindowButtonsOverlay();

  return (
    <div className="flex h-full w-settings-nav shrink-0 flex-col border-r border-border bg-background">
      <div
        className={cn(
          TITLE_BAR_ROW,
          "flex shrink-0 items-center justify-between border-b border-border px-ui-lg",
          windowButtonsOverlay && WINDOW_BUTTONS_INSET
        )}
        data-tauri-drag-region={windowButtonsOverlay || undefined}
      >
        <span
          className="type-ui-sm tracking-wide text-subtle uppercase"
          data-tauri-drag-region={windowButtonsOverlay || undefined}
        >
          Settings
        </span>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              aria-label="Close settings"
              className="rounded p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              onClick={onClose}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            <span className="inline-flex items-center gap-1.5">
              Close <KeyboardShortcut shortcut="Escape" />
            </span>
          </TooltipContent>
        </Tooltip>
      </div>

      <nav className="flex-1 overflow-y-auto p-2">
        {NAV_ITEMS.map(({ icon: Icon, id, label }) => (
          <button
            className={cn(
              "type-ui flex w-full items-center gap-ui-md rounded-md px-ui-md py-ui-sm transition-colors",
              active === id
                ? "bg-accent text-accent-foreground"
                : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
              "disabled:pointer-events-none disabled:opacity-50"
            )}
            disabled={isLocked && active !== id}
            key={id}
            onClick={() => onNavigate(id)}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
