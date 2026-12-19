import {
  buildRrule,
  formatDateOnly,
  optionsForFreq,
  optionsWithEnd,
  parseLocalISO,
  parseRrule,
  type RecurrenceFreq,
  type RecurrenceOptions,
  type RecurrenceWeekday,
  rruleEditWouldDegrade,
  rruleToLabel,
  rruleToShortLabel,
} from "@pikos/core";
import { addMonths, format } from "date-fns";
import { Repeat2 } from "lucide-react";
import { type RefObject, useState } from "react";

import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { POPOVER_COLLISION_PADDING } from "@/shared/hooks/useBesideSide";
import { useNow } from "@/shared/hooks/useNow";

import { FLOATING_GROUPED_CLASS } from "./floatingPanel";
import { type AnchoredOpen, PickerTrigger } from "./PickerTrigger";
import { rowValueClass, usePopoverRow, useRowPlacement } from "./popoverRow";
import { propertyChipClass, useIsPropertyChip } from "./propertyChip";
import {
  computePresets,
  type Preset,
  presetRrule,
  shapesMatch,
} from "./recurrence/recurrenceConstants";
import { RecurrenceCustomEditor } from "./recurrence/RecurrenceCustomEditor";
import { RecurrenceEndsEditor, type RecurrenceEndType } from "./recurrence/RecurrenceEndsEditor";
import { RecurrenceCustomToggle, RecurrencePresetList } from "./recurrence/RecurrencePresetList";
import { RowValueChevron } from "./RowValueChevron";
import { SettingsCard } from "./SettingsGroup";

export interface RecurrencePopoverProps {
  rrule: string | null;
  onChange: (rrule: string | null) => void;
  /** ISO start date of the anchor occurrence, used for contextual preset labels. When absent,
   * presets are hidden and only Custom controls appear. */
  anchorDate?: string | null;
  disabled?: boolean;
  readOnly?: boolean;
  disabledHint?: string;
  /** "compact" is icon-only with no rule or override and icon plus short label when set, so the
   * empty state is unobtrusive; "icon" adds a hover tooltip. */
  variant?: "icon" | "label" | "compact";
  /** External label shown next to the icon when no rrule is set, such as an NLP preview like "3 occurrences". */
  overrideLabel?: string;
  onClose?: () => void;
  anchored?: AnchoredOpen;
}

/** The month the Ends calendar first shows: the rule's end date, else this month. */
function initialUntilView(rrule: string | null): Date {
  const until = rrule ? parseRrule(rrule)?.until : undefined;
  return until ? parseLocalISO(until) : new Date();
}

const NO_REPEAT_LABEL = "Does not repeat";

/** A rule in the words its picker uses, as "Every week on Tuesday". */
function formatFullLabel(rrule: string): string {
  const label = rruleToLabel(rrule);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function RecurrencePopover({
  anchorDate,
  anchored,
  disabled = false,
  disabledHint,
  onChange,
  onClose,
  overrideLabel,
  readOnly = false,
  rrule,
  variant = "label",
}: RecurrencePopoverProps) {
  const { weekStart } = useAppSettings();
  const asChip = useIsPropertyChip();
  const row = usePopoverRow();
  const { measureContent, side: contentSide, sideOffset } = useRowPlacement();
  const [ownOpen, setOwnOpen] = useState(false);
  const open = anchored !== undefined || ownOpen;
  const [customManuallyExpanded, setCustomManuallyExpanded] = useState(false);
  const [untilViewYear, setUntilViewYear] = useState(() => initialUntilView(rrule).getFullYear());
  const [untilViewMonth, setUntilViewMonth] = useState(() => initialUntilView(rrule).getMonth());
  const now = useNow();

  // Draft state for numeric inputs: emits only on commit (blur/Enter), so keystrokes never emit
  // invalid rrules.
  const [countDraft, setCountDraft] = useState<string>("");
  const [intervalDraft, setIntervalDraft] = useState<string>("");
  const [intervalFocused, setIntervalFocused] = useState(false);
  const [countFocused, setCountFocused] = useState(false);

  const options = rrule ? parseRrule(rrule) : null;
  const hasRule = options !== null;
  const degradeLocked = !!rrule && rruleEditWouldDegrade(rrule);
  const effectiveReadOnly = readOnly || degradeLocked;
  const triggerLabel =
    rrule && hasRule ? rruleToShortLabel(rrule) : (overrideLabel ?? NO_REPEAT_LABEL);
  // The trigger shows the short cadence; its name carries the whole rule, since screen readers
  // don't see the date chip beside it that conveys the weekday.
  const fullLabel = rrule && hasRule ? formatFullLabel(rrule) : (overrideLabel ?? NO_REPEAT_LABEL);

  const anchor = anchorDate ? parseLocalISO(anchorDate) : now;
  const presets = computePresets(anchor);

  const activePreset = options
    ? (presets.find((p) => shapesMatch(options, p.options)) ?? null)
    : null;
  const isCustomShape = hasRule && !activePreset;
  const customVisible = isCustomShape || customManuallyExpanded;

  function emit(next: RecurrenceOptions | null) {
    onChange(next ? buildRrule(next) : null);
  }

  function handleSelectPreset(preset: Preset) {
    setCustomManuallyExpanded(false);
    const next = presetRrule(preset, options);
    if (next) onChange(next);
  }

  function handleSelectNone() {
    if (hasRule) onChange(null);
    handleOpenChange(false);
  }

  function handleToggleCustom() {
    if (isCustomShape) return;
    setCustomManuallyExpanded((prev) => !prev);
  }

  function handleSelectFreq(freq: RecurrenceFreq) {
    // Re-clicking the current freq must be a no-op: optionsForFreq whitelists per
    // freq, so a re-emit strips the BY* terms that freq can't carry — a monthly
    // "every Friday" rule would lose its BYDAY and become monthly-on-the-anchor.
    if (freq === options?.freq) return;
    emit(options ? optionsForFreq(options, freq) : { freq, interval: 1 });
  }

  function handleIntervalCommit() {
    setIntervalFocused(false);
    if (!options) {
      setIntervalDraft("");
      return;
    }
    const parsed = parseInt(intervalDraft, 10);
    if (!isNaN(parsed) && parsed > 0) emit({ ...options, interval: parsed });
    setIntervalDraft("");
  }

  function handleIntervalCancel() {
    setIntervalDraft("");
    setIntervalFocused(false);
  }

  function handleIntervalFocus() {
    setIntervalDraft(String(options?.interval ?? 1));
    setIntervalFocused(true);
  }

  function handleToggleWeekday(day: RecurrenceWeekday) {
    if (!options) return;
    const current = options.byweekday ?? [];
    const next = current.includes(day) ? current.filter((d) => d !== day) : [...current, day];
    const sorted = [...next].sort((a, b) => a - b);
    const nextOpts: RecurrenceOptions = { ...options };
    delete nextOpts.byweekdayOrdinals;
    if (sorted.length === 0) delete nextOpts.byweekday;
    else nextOpts.byweekday = sorted;
    emit(nextOpts);
  }

  function handleSelectEnd(type: RecurrenceEndType) {
    if (!options) return;
    if (type === "until") {
      const until = options.until ?? format(addMonths(new Date(), 3), "yyyy-MM-dd");
      emit(optionsWithEnd(options, { until }));
    } else if (type === "count") {
      emit(optionsWithEnd(options, { count: options.count ?? 10 }));
    } else {
      emit(optionsWithEnd(options, null));
    }
  }

  function handleUntilSelect(date: Date) {
    if (!options) return;
    emit(optionsWithEnd(options, { until: formatDateOnly(date) }));
  }

  function handleCountCommit() {
    setCountFocused(false);
    if (!options) {
      setCountDraft("");
      return;
    }
    const parsed = parseInt(countDraft, 10);
    if (!isNaN(parsed) && parsed > 0) emit(optionsWithEnd(options, { count: parsed }));
    setCountDraft("");
  }

  function handleCountCancel() {
    setCountDraft("");
    setCountFocused(false);
  }

  function handleCountFocus() {
    // Blank the display on focus so typing replaces, not appends — prevents
    // the Google iOS "8" → "18" trap.
    setCountDraft("");
    setCountFocused(true);
  }

  function handleOpenChange(next: boolean) {
    if (effectiveReadOnly || disabled) return;
    if (!next) {
      setCountDraft("");
      setIntervalDraft("");
      setIntervalFocused(false);
      setCountFocused(false);
      setCustomManuallyExpanded(false);
      anchored?.onClose();
    } else if (options?.until) {
      const d = parseLocalISO(options.until);
      setUntilViewYear(d.getFullYear());
      setUntilViewMonth(d.getMonth());
    }
    setOwnOpen(next);
  }

  const endType: RecurrenceEndType =
    options?.count != null ? "count" : options?.until ? "until" : "never";

  const intervalDisplay = intervalFocused ? intervalDraft : String(options?.interval ?? 1);
  const countDisplay = countFocused
    ? countDraft
    : options?.count != null
      ? String(options.count)
      : "";

  const hasLabelContent = hasRule || !!overrideLabel;
  const triggerName = hasLabelContent ? `Repeat: ${fullLabel}` : "Set repeat";
  const showLabel =
    !!row || variant === "label" || ((variant === "compact" || asChip) && hasLabelContent);
  const isIconOnly = !showLabel;
  const iconTooltipText = disabled
    ? (disabledHint ?? "Set a date first")
    : degradeLocked
      ? "This repeat can't be edited here"
      : triggerName;

  const isLocked = disabled || effectiveReadOnly;
  const triggerButton = row ? (
    <button
      aria-label={triggerName}
      className={cn(
        rowValueClass(hasLabelContent),
        // A button's default pointer cursor on a value that refuses the edit offers something it
        // will not do.
        isLocked && "cursor-default hover:bg-transparent hover:text-text-secondary"
      )}
      type="button"
    >
      <span className="truncate">{triggerLabel}</span>
      {!isLocked && <RowValueChevron />}
    </button>
  ) : (
    <button
      aria-label={triggerName}
      className={cn(
        "inline-flex items-center gap-1 rounded focus-ring transition-colors",
        asChip
          ? propertyChipClass(hasLabelContent)
          : isIconOnly
            ? "shrink-0 whitespace-nowrap"
            : // In label mode the chip may shrink inside a bounded flex row; the label truncates,
              // the icon never shrinks.
              "min-w-0 text-sm",
        disabled
          ? "cursor-not-allowed text-muted-foreground/30"
          : effectiveReadOnly
            ? // A button's default pointer cursor on a chip that refuses the edit offers something it
              // will not do.
              "cursor-default text-muted-foreground"
            : hasLabelContent
              ? "text-muted-foreground hover:text-foreground"
              : "text-subtle hover:text-muted-foreground"
      )}
      type="button"
    >
      <Repeat2 aria-hidden="true" className="shrink-0" size={13} />
      {showLabel && <span className="truncate">{triggerLabel}</span>}
    </button>
  );

  if (isLocked) {
    // Degrade-locked chips get a tooltip even in label mode so the disabled edit has an
    // explanation.
    if (isIconOnly || degradeLocked) {
      return (
        <Tooltip>
          <TooltipTrigger asChild>{triggerButton}</TooltipTrigger>
          <TooltipContent side="bottom">{iconTooltipText}</TooltipContent>
        </Tooltip>
      );
    }
    return triggerButton;
  }

  return (
    <Popover onOpenChange={handleOpenChange} open={open}>
      {anchored ? (
        <PickerTrigger anchored={anchored}>{triggerButton}</PickerTrigger>
      ) : isIconOnly ? (
        <Tooltip>
          <PopoverTrigger asChild>
            <TooltipTrigger asChild>{triggerButton}</TooltipTrigger>
          </PopoverTrigger>
          <TooltipContent side="bottom">{iconTooltipText}</TooltipContent>
        </Tooltip>
      ) : (
        <PopoverTrigger asChild>{triggerButton}</PopoverTrigger>
      )}
      {row && <PopoverAnchor virtualRef={row as RefObject<HTMLElement>} />}

      <PopoverContent
        align="start"
        className={cn(
          FLOATING_GROUPED_CLASS,
          "max-h-(--radix-popover-content-available-height) w-[calc(288px*var(--ui-text-scale,1))] overflow-y-auto"
        )}
        collisionPadding={POPOVER_COLLISION_PADDING}
        ref={measureContent}
        side={contentSide}
        sideOffset={sideOffset}
        sticky="always"
        {...(onClose && {
          onCloseAutoFocus: (e: Event) => {
            e.preventDefault();
            onClose();
          },
        })}
      >
        <RecurrencePresetList
          activePresetId={activePreset?.id ?? null}
          hasRule={hasRule}
          onSelectNone={handleSelectNone}
          onSelectPreset={handleSelectPreset}
          presets={presets}
        />

        <SettingsCard
          className={cn(presets.length > 0 && "mt-[calc(6px*var(--ui-text-scale,1))]")}
          dense
        >
          {presets.length > 0 && (
            <RecurrenceCustomToggle
              customVisible={customVisible}
              isCustomShape={isCustomShape}
              onToggleCustom={handleToggleCustom}
            />
          )}
          {(customVisible || presets.length === 0) && (
            <RecurrenceCustomEditor
              intervalDisplay={intervalDisplay}
              intervalFocused={intervalFocused}
              onIntervalCancel={handleIntervalCancel}
              onIntervalChange={setIntervalDraft}
              onIntervalCommit={handleIntervalCommit}
              onIntervalFocus={handleIntervalFocus}
              onSelectFreq={handleSelectFreq}
              onToggleWeekday={handleToggleWeekday}
              options={options}
            />
          )}
        </SettingsCard>

        {hasRule && (
          <RecurrenceEndsEditor
            countDisplay={countDisplay}
            endType={endType}
            onCountCancel={handleCountCancel}
            onCountChange={setCountDraft}
            onCountCommit={handleCountCommit}
            onCountFocus={handleCountFocus}
            onSelectEnd={handleSelectEnd}
            onUntilSelect={handleUntilSelect}
            onUntilViewMonthChange={setUntilViewMonth}
            onUntilViewYearChange={setUntilViewYear}
            options={options}
            untilViewMonth={untilViewMonth}
            untilViewYear={untilViewYear}
            weekStartsOn={weekStart}
          />
        )}

        {hasRule && rrule && !activePreset && (
          <p className="px-[calc(8px*var(--ui-text-scale,1))] pt-[calc(6px*var(--ui-text-scale,1))] pb-[calc(2px*var(--ui-text-scale,1))] text-sm text-text-tertiary first-letter:uppercase">
            {rruleToLabel(rrule)}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
