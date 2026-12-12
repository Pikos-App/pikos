import {
  Bell,
  Calendar,
  CalendarClock,
  Cloud,
  Code2,
  Database,
  Keyboard,
  Settings,
} from "lucide-react";

import { cn } from "@/lib/utils";
import { SidebarIconSlot } from "@/shared/components/SidebarListItem";
import { SIDEBAR_ENTRY_BOX, sidebarRowStyle } from "@/shared/components/sidebarRow";
import { useInterfaceSettings } from "@/shared/context/InterfaceSettingsContext";
import type { SettingsSection } from "@/shared/context/UIContext";
import { useSidebarWidth } from "@/shared/hooks/useSidebarWidth";
import { TITLE_BAR_ROW, useWindowButtonsOverlay } from "@/shared/hooks/useWindowButtonsOverlay";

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
}

/** Settings' sections, dressed as the main window's sidebar: its width, ground, rows and icons. */
export function SettingsNav({ active, isLocked, onNavigate }: SettingsNavProps) {
  // Settings covers the whole window, so on the Mac the nav's top row sits under the window
  // buttons and drags the window, as the sidebar's does.
  const windowButtonsOverlay = useWindowButtonsOverlay();
  const width = useSidebarWidth();
  const { density } = useInterfaceSettings();

  return (
    <div
      className="flex h-full shrink-0 flex-col border-r border-border-hairline bg-sidebar"
      style={{ width }}
    >
      <div
        className={cn(TITLE_BAR_ROW, "shrink-0")}
        data-tauri-drag-region={windowButtonsOverlay || undefined}
      />

      <nav
        aria-label="Settings sections"
        className="flex flex-1 flex-col gap-0.5 overflow-y-auto px-1 pt-2"
      >
        {NAV_ITEMS.map(({ icon: Icon, id, label }) => (
          <button
            aria-current={active === id ? "page" : undefined}
            className={cn(
              SIDEBAR_ENTRY_BOX,
              "w-full transition-[background-color,color] duration-[120ms] ease-out",
              active === id
                ? "bg-surface-sidebar-selected font-medium text-foreground"
                : "font-normal text-muted-foreground hover:bg-surface-hover-fill hover:text-foreground",
              "disabled:pointer-events-none disabled:opacity-50"
            )}
            disabled={isLocked && active !== id}
            key={id}
            onClick={() => onNavigate(id)}
            style={sidebarRowStyle(density)}
          >
            <SidebarIconSlot>
              <Icon size={16} />
            </SidebarIconSlot>
            <span className="truncate">{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
