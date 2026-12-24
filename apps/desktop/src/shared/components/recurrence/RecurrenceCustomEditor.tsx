import type { RecurrenceFreq, RecurrenceOptions, RecurrenceWeekday } from "@pikos/core";
import { ChevronDown } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { MenuItemCheck } from "@/shared/components/MenuItemCheck";
import { SettingsBlock, SettingsRow } from "@/shared/components/SettingsGroup";

import { FREQ_UNIT_LABELS, RECURRENCE_FIELD_CLASS, WEEKDAYS } from "./recurrenceConstants";

const RAISED_BUTTON_CLASS = buttonVariants({ variant: "raised" });

export interface RecurrenceCustomEditorProps {
  options: RecurrenceOptions | null;
  /** Owned by the parent so blur/Enter still triggers a single emit even when this subcomponent
   * unmounts (the user clicks a preset). */
  intervalDisplay: string;
  intervalFocused: boolean;
  onIntervalChange: (raw: string) => void;
  onIntervalFocus: () => void;
  onIntervalCommit: () => void;
  onIntervalCancel: () => void;
  onSelectFreq: (freq: RecurrenceFreq) => void;
  onToggleWeekday: (day: RecurrenceWeekday) => void;
}

/** The custom rule's rows, under the Custom… row in its card. */
export function RecurrenceCustomEditor({
  intervalDisplay,
  onIntervalCancel,
  onIntervalChange,
  onIntervalCommit,
  onIntervalFocus,
  onSelectFreq,
  onToggleWeekday,
  options,
}: RecurrenceCustomEditorProps) {
  const hasRule = options !== null;

  return (
    <>
      <SettingsRow dense label="Every">
        <input
          aria-label="Recurrence interval"
          className={cn(RECURRENCE_FIELD_CLASS, "w-[calc(40px*var(--ui-text-scale,1))]")}
          inputMode="numeric"
          onBlur={onIntervalCommit}
          onChange={(event) => onIntervalChange(event.target.value.replace(/\D/g, "").slice(0, 3))}
          onFocus={onIntervalFocus}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              onIntervalCommit();
              event.currentTarget.blur();
            }
            if (event.key === "Escape") {
              onIntervalCancel();
              event.currentTarget.blur();
            }
          }}
          value={intervalDisplay}
        />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className={cn(
                RAISED_BUTTON_CLASS,
                "gap-[calc(5px*var(--ui-text-scale,1))] pr-[calc(6px*var(--ui-text-scale,1))] pl-[calc(8px*var(--ui-text-scale,1))] text-base font-normal"
              )}
              type="button"
            >
              <span>
                {options
                  ? options.interval === 1
                    ? FREQ_UNIT_LABELS[options.freq].singular
                    : FREQ_UNIT_LABELS[options.freq].plural
                  : "Week"}
              </span>
              <ChevronDown aria-hidden="true" className="size-3 text-text-tertiary" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            className="w-max min-w-[calc(120px*var(--ui-text-scale,1))]"
          >
            {(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"] as RecurrenceFreq[]).map((freq) => {
              const isCurrent = options?.freq === freq;

              return (
                <DropdownMenuItem
                  aria-checked={isCurrent}
                  key={freq}
                  onSelect={() => onSelectFreq(freq)}
                  role="menuitemradio"
                >
                  <MenuItemCheck checked={isCurrent} />
                  <span>
                    {options?.interval === 1 || !options
                      ? FREQ_UNIT_LABELS[freq].singular
                      : FREQ_UNIT_LABELS[freq].plural}
                  </span>
                </DropdownMenuItem>
              );
            })}
          </DropdownMenuContent>
        </DropdownMenu>
      </SettingsRow>

      {hasRule && options.freq === "WEEKLY" && (
        <SettingsBlock className="flex gap-[calc(4px*var(--ui-text-scale,1))]" dense>
          {WEEKDAYS.map(({ full, short, value }) => {
            const isActive = options.byweekday?.includes(value) ?? false;
            return (
              <button
                aria-label={full}
                aria-pressed={isActive}
                className={cn(
                  "size-[calc(26px*var(--ui-text-scale,1))] rounded-full text-sm font-medium focus-ring transition-colors",
                  isActive
                    ? "bg-action text-text-inverse"
                    : "text-text-secondary hover:bg-surface-popover-hover hover:text-foreground"
                )}
                key={value}
                onClick={() => onToggleWeekday(value)}
                type="button"
              >
                {short}
              </button>
            );
          })}
        </SettingsBlock>
      )}
    </>
  );
}
