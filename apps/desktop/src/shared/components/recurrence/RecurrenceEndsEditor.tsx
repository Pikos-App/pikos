import { parseLocalISO, type RecurrenceOptions } from "@pikos/core";
import { format } from "date-fns";
import { useState } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { rowValueClass } from "@/shared/components/popoverRow";
import { RowValueChevron } from "@/shared/components/RowValueChevron";
import {
  CARD_SEGMENT_CLASS,
  SEGMENT_TRACK_ON_CARD_CLASS,
  segmentClass,
} from "@/shared/components/segmented";
import { SettingsCard, SettingsRow } from "@/shared/components/SettingsGroup";

import { MiniCalendar } from "../MiniCalendar";
import { RECURRENCE_FIELD_CLASS } from "./recurrenceConstants";

export type RecurrenceEndType = "never" | "until" | "count";

export interface RecurrenceEndsEditorProps {
  options: RecurrenceOptions;
  endType: RecurrenceEndType;
  weekStartsOn: 0 | 1;
  /** Owned by the parent so popover open/close transitions seed it from the current until value. */
  untilViewYear: number;
  untilViewMonth: number;
  onUntilViewYearChange: (year: number) => void;
  onUntilViewMonthChange: (month: number) => void;
  countDisplay: string;
  onCountChange: (raw: string) => void;
  onCountFocus: () => void;
  onCountCommit: () => void;
  onCountCancel: () => void;
  onSelectEnd: (type: RecurrenceEndType) => void;
  onUntilSelect: (date: Date) => void;
}

const END_TYPES: readonly (readonly [RecurrenceEndType, string])[] = [
  ["never", "Never"],
  ["until", "On"],
  ["count", "After"],
];

function formatEndDateLabel(iso: string | undefined): string {
  if (!iso) return "Pick date";
  const d = parseLocalISO(iso);
  return format(d, "MMM d, yyyy");
}

export function RecurrenceEndsEditor({
  countDisplay,
  endType,
  onCountCancel,
  onCountChange,
  onCountCommit,
  onCountFocus,
  onSelectEnd,
  onUntilSelect,
  onUntilViewMonthChange,
  onUntilViewYearChange,
  options,
  untilViewMonth,
  untilViewYear,
  weekStartsOn,
}: RecurrenceEndsEditorProps) {
  const [untilCalendarOpen, setUntilCalendarOpen] = useState(false);

  function handleUntilSelect(date: Date) {
    onUntilSelect(date);
    setUntilCalendarOpen(false);
  }

  return (
    <SettingsCard className="mt-[calc(6px*var(--ui-text-scale,1))]" dense>
      <SettingsRow dense label="Ends">
        <div aria-label="Ends" className={SEGMENT_TRACK_ON_CARD_CLASS} role="group">
          {END_TYPES.map(([type, label]) => {
            const isActive = endType === type;
            return (
              <button
                aria-pressed={isActive}
                className={cn(segmentClass(isActive), CARD_SEGMENT_CLASS)}
                key={type}
                onClick={() => onSelectEnd(type)}
                type="button"
              >
                {label}
              </button>
            );
          })}
        </div>
      </SettingsRow>

      {endType === "until" && (
        <SettingsRow dense label="End date">
          <Popover onOpenChange={setUntilCalendarOpen} open={untilCalendarOpen}>
            <PopoverTrigger asChild>
              <button className={rowValueClass(true)} type="button">
                <span>{formatEndDateLabel(options.until)}</span>
                <RowValueChevron />
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-[calc(240px*var(--ui-text-scale,1))] p-3">
              <MiniCalendar
                month={untilViewMonth}
                onNext={() => {
                  if (untilViewMonth === 11) {
                    onUntilViewMonthChange(0);
                    onUntilViewYearChange(untilViewYear + 1);
                  } else {
                    onUntilViewMonthChange(untilViewMonth + 1);
                  }
                }}
                onPrev={() => {
                  if (untilViewMonth === 0) {
                    onUntilViewMonthChange(11);
                    onUntilViewYearChange(untilViewYear - 1);
                  } else {
                    onUntilViewMonthChange(untilViewMonth - 1);
                  }
                }}
                onSelect={handleUntilSelect}
                selectedDate={options.until ? parseLocalISO(options.until) : null}
                weekStartsOn={weekStartsOn}
                year={untilViewYear}
              />
            </PopoverContent>
          </Popover>
        </SettingsRow>
      )}

      {endType === "count" && (
        <SettingsRow dense label={options.count === 1 ? "Time" : "Times"}>
          <input
            aria-label="Number of times"
            className={cn(RECURRENCE_FIELD_CLASS, "w-[calc(48px*var(--ui-text-scale,1))]")}
            inputMode="numeric"
            onBlur={onCountCommit}
            onChange={(event) => onCountChange(event.target.value.replace(/\D/g, "").slice(0, 4))}
            onFocus={onCountFocus}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onCountCommit();
                event.currentTarget.blur();
              }
              if (event.key === "Escape") {
                onCountCancel();
                event.currentTarget.blur();
              }
            }}
            placeholder={String(options.count ?? 10)}
            value={countDisplay}
          />
        </SettingsRow>
      )}
    </SettingsCard>
  );
}
