import { Bell, BellOff } from "lucide-react";
import { useEffect, useState } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  DAY_BEFORE_SENTINEL,
  type PageReminderChoice,
  usePageReminders,
} from "@/features/editor/hooks/usePageReminders";
import { cn } from "@/lib/utils";
import { MENU_PICKER_WIDTH_CLASS } from "@/shared/components/floatingPanel";
import { MenuItemCheck } from "@/shared/components/MenuItemCheck";
import { rowValueClass, usePopoverRow } from "@/shared/components/popoverRow";
import { propertyChipClass, useIsPropertyChip } from "@/shared/components/propertyChip";
import { RowValueChevron } from "@/shared/components/RowValueChevron";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import type { ReminderLeadTime } from "@/shared/context/AppSettingsContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { createLogger } from "@/shared/logger";
import { getPlatform } from "@/shared/platform";

const log = createLogger("ReminderDropdown");

/** Spelled out, as the phone writes them; Settings' default reminder offers the same list. */
export const LEAD_TIME_OPTIONS: { id: ReminderLeadTime; label: string }[] = [
  { id: 0, label: "At the time" },
  { id: 5, label: "5 minutes before" },
  { id: 10, label: "10 minutes before" },
  { id: 15, label: "15 minutes before" },
  { id: 30, label: "30 minutes before" },
  { id: 60, label: "1 hour before" },
  { id: 120, label: "2 hours before" },
  { id: 1440, label: "1 day before" },
];

// An all-day page has no start time, so no lead time can anchor its reminder: it gets one option,
// resolved by the scheduler's day-before arm (`pikos_db::due_day_before_reminders`).
const ALL_DAY_OPTIONS: { id: PageReminderChoice; label: string }[] = [
  { id: DAY_BEFORE_SENTINEL, label: "Day before at 9:00" },
];

/** What the properties row's chip shows beside the bell, short enough to keep the row on one line. */
const SHORT_LABELS: Record<PageReminderChoice, string> = {
  0: "At the time",
  5: "5 min",
  10: "10 min",
  15: "15 min",
  30: "30 min",
  60: "1 hour",
  120: "2 hours",
  1440: "1 day",
  [DAY_BEFORE_SENTINEL]: "Day before",
};

function sortedChoices(choices: PageReminderChoice[]): PageReminderChoice[] {
  return [...choices].sort((a, b) => a - b);
}

/** The reminder chip's name: every reminder that will ring, earliest lead time first. */
export function reminderChipName(choices: PageReminderChoice[]): string {
  const labels = [...LEAD_TIME_OPTIONS, ...ALL_DAY_OPTIONS];
  const set = sortedChoices(choices)
    .map((id) => labels.find((option) => option.id === id))
    .filter((option) => option !== undefined);
  if (set.length === 0) return "Reminder: None";

  return `Reminder: ${set.map((option) => option.label).join(", ")}`;
}

/** The chip's visible value: the first reminder its name reads, then how many more. */
export function reminderChipValue(choices: PageReminderChoice[]): string | null {
  const [first, ...rest] = sortedChoices(choices);
  if (first === undefined) return null;

  const label = SHORT_LABELS[first];
  return rest.length > 0 ? `${label} +${rest.length}` : label;
}

export interface ReminderDropdownProps {
  pageId: string;
  iconSize?: number;
  /** The page is scheduled all-day, so it takes the day-before anchor instead of lead times. */
  allDay?: boolean;
}

export function ReminderDropdown({ allDay = false, iconSize = 14, pageId }: ReminderDropdownProps) {
  const { defaultReminderMinutes, notificationsEnabled } = useAppSettings();
  const { storage } = useWorkspace();
  const [systemBlocked, setSystemBlocked] = useState(false);
  const asChip = useIsPropertyChip();
  const row = usePopoverRow();

  const {
    activeReminders,
    add,
    hasCustomReminders,
    isNone,
    load,
    remove,
    resetToDefault,
    setNone,
  } = usePageReminders(storage, pageId);

  useEffect(() => {
    void load();
  }, [storage, pageId]);

  // Asked again on each return to the window, since the block is lifted in System Settings.
  useEffect(() => {
    function recheck() {
      void getPlatform()
        .checkNotificationPermission()
        .then((granted) => setSystemBlocked(granted === false));
    }

    recheck();
    window.addEventListener("focus", recheck);
    return () => window.removeEventListener("focus", recheck);
  }, []);

  /** The same request Settings › Reminders makes: on macOS, with Pikos blocked, it opens Pikos's
   *  page in System Settings rather than asking. */
  async function handleOpenSystemSettings() {
    try {
      const granted = await getPlatform().requestNotificationPermission();
      setSystemBlocked(!granted);
    } catch (e) {
      log.error("requestNotificationPermission failed", e);
    }
  }

  const wontRingReason = !notificationsEnabled
    ? "Reminders are turned off in Settings"
    : systemBlocked
      ? "Notifications blocked by your system"
      : null;
  const options = allDay ? ALL_DAY_OPTIONS : LEAD_TIME_OPTIONS;
  const ringing: PageReminderChoice[] = isNone
    ? []
    : hasCustomReminders
      ? activeReminders.map((r) => r.minutesBefore as PageReminderChoice)
      : allDay
        ? []
        : [defaultReminderMinutes];
  const chipName = reminderChipName(ringing);
  const chipValue = asChip ? reminderChipValue(ringing) : null;

  function isActive(minutes: PageReminderChoice): boolean {
    const isExplicit = activeReminders.some((r) => r.minutesBefore === minutes);
    // The global default is a lead time, so it never stands in for an all-day page, which reminds
    // only when the user asks.
    const isDefault =
      !allDay && !hasCustomReminders && !isNone && minutes === defaultReminderMinutes;
    return isExplicit || isDefault;
  }

  const activeLabels = options.filter((opt) => isActive(opt.id)).map((opt) => opt.label);
  const summary = activeLabels.length > 0 ? activeLabels.join(", ") : "None";

  function handleToggle(minutes: PageReminderChoice) {
    const existing = activeReminders.find((r) => r.minutesBefore === minutes);
    if (existing) {
      void remove(existing.id);
    } else {
      void add(minutes);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {row ? (
          <button
            aria-label={chipName}
            className={cn(rowValueClass(activeLabels.length > 0), wontRingReason && "opacity-40")}
            title={
              wontRingReason
                ? `Won’t ring: ${wontRingReason.charAt(0).toLowerCase()}${wontRingReason.slice(1)}`
                : undefined
            }
          >
            <span className="truncate">{summary}</span>
            <RowValueChevron />
          </button>
        ) : (
          <button
            aria-label={chipName}
            className={cn(
              asChip
                ? propertyChipClass(!isNone)
                : "inline-flex items-center rounded focus-ring transition-colors hover:text-muted-foreground",
              (wontRingReason || (isNone && !asChip)) && "opacity-40"
            )}
            title={
              wontRingReason
                ? `Won’t ring: ${wontRingReason.charAt(0).toLowerCase()}${wontRingReason.slice(1)}`
                : undefined
            }
          >
            {isNone ? (
              <BellOff style={{ height: iconSize, width: iconSize }} />
            ) : hasCustomReminders ? (
              <Bell className="fill-current" style={{ height: iconSize, width: iconSize }} />
            ) : (
              <Bell style={{ height: iconSize, width: iconSize }} />
            )}
            {chipValue && <span>{chipValue}</span>}
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className={MENU_PICKER_WIDTH_CLASS}>
        {wontRingReason && (
          <div className="px-[calc(8px*var(--ui-text-scale,1))] py-[calc(4px*var(--ui-text-scale,1))] text-sm text-due-soon">
            {wontRingReason}
          </div>
        )}
        {notificationsEnabled && systemBlocked && (
          <DropdownMenuItem
            className="text-muted-foreground"
            onClick={() => void handleOpenSystemSettings()}
          >
            Open System Settings
          </DropdownMenuItem>
        )}

        <DropdownMenuItem
          aria-checked={isNone}
          onClick={() => void (isNone ? resetToDefault() : setNone())}
          role="menuitemcheckbox"
        >
          <MenuItemCheck checked={isNone} />
          <span>None</span>
        </DropdownMenuItem>

        <DropdownMenuSeparator />

        {options.map((opt) => {
          const checked = isActive(opt.id);
          return (
            <DropdownMenuItem
              aria-checked={checked}
              key={opt.id}
              onClick={() => handleToggle(opt.id)}
              role="menuitemcheckbox"
            >
              <MenuItemCheck checked={checked} />
              <span className="whitespace-nowrap">{opt.label}</span>
            </DropdownMenuItem>
          );
        })}

        {(hasCustomReminders || isNone) && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-muted-foreground"
              onClick={() => void resetToDefault()}
            >
              {/* An all-day page has no default to fall back to — clearing its
                  rows leaves it with no reminder, so don't call it a reset. */}
              {allDay ? "Clear" : "Reset to default"}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
