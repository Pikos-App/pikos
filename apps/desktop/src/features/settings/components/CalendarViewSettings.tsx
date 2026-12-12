import type { CalendarDayCount, CalendarDensity } from "@pikos/core";
import { CALENDAR_DENSITY_STEPS } from "@pikos/core";

import { useAppSettings } from "@/shared/context/AppSettingsContext";
import type { WeekStart } from "@/shared/context/AppSettingsContext";
import {
  CALENDAR_TEXT_SIZES,
  type CalendarTextSize,
  useCalendarSettings,
} from "@/shared/context/CalendarSettingsContext";

import { SettingChoice } from "./SettingChoice";
import { SettingSelect } from "./SettingSelect";
import { SettingsSection } from "./SettingsSection";

const CALENDAR_DAY_COUNT_OPTIONS: readonly { id: CalendarDayCount; label: string }[] = [
  { id: 1, label: "1" },
  { id: 3, label: "3" },
  { id: 5, label: "5" },
  { id: "mf", label: "M–F" },
  { id: 7, label: "7" },
];

/** One name per step, smallest first; the phone's three names sit on the steps nearest its own. */
const CALENDAR_DENSITY_NAMES: Record<CalendarDensity, string> = {
  30: "Tight",
  40: "Compact",
  52: "Snug",
  64: "Normal",
  76: "Roomy",
  88: "Spacious",
};

const CALENDAR_DENSITY_OPTIONS: readonly { id: CalendarDensity; label: string }[] =
  CALENDAR_DENSITY_STEPS.map((step) => ({ id: step, label: CALENDAR_DENSITY_NAMES[step] }));

const CALENDAR_TEXT_SIZE_OPTIONS: readonly { id: CalendarTextSize; label: string }[] =
  CALENDAR_TEXT_SIZES.map((size) => ({ id: size, label: String(size) }));

const WEEK_START_OPTIONS: readonly { id: WeekStart; label: string }[] = [
  { id: 1, label: "Monday" },
  { id: 0, label: "Sunday" },
];

export function CalendarViewSettings() {
  const { setWeekStart, weekStart } = useAppSettings();
  const { dayCount, density, setDayCount, setDensity, setTextSize, textSize } =
    useCalendarSettings();

  return (
    <div className="max-w-settings">
      <SettingsSection title="Calendar">
        <div className="rounded-lg border border-border bg-card px-ui-xl">
          <SettingSelect
            description="Text size for event titles and time labels."
            label="Calendar text size"
            onChange={setTextSize}
            options={CALENDAR_TEXT_SIZE_OPTIONS}
            value={textSize}
          />
          <SettingSelect
            description="How tall each hour row renders. ⌥⌘= and ⌥⌘− step it from anywhere."
            label="Calendar density"
            onChange={setDensity}
            options={CALENDAR_DENSITY_OPTIONS}
            value={density}
          />
          <SettingChoice
            description="Number of day columns in the calendar. Narrow windows may show fewer."
            label="Calendar days shown"
            onChange={setDayCount}
            options={CALENDAR_DAY_COUNT_OPTIONS}
            value={dayCount}
          />
          <SettingChoice
            description="Controls the calendar and date picker layout."
            label="Week starts on"
            onChange={setWeekStart}
            options={WEEK_START_OPTIONS}
            value={weekStart}
          />
        </div>
      </SettingsSection>
    </div>
  );
}
