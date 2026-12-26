import type { TimeSlot } from "@pikos/core";
import {
  computeEndTimeLabel,
  DAYS_PRESETS,
  DURATION_PRESETS,
  formatClockTime,
  formatDayAndTime,
  formatDurationLabel,
  formatTriggerLabel,
  isAllDayIso,
  parseCustomDurationStr,
  parseLocalISO,
  TIME_SLOTS,
  toISODateOnly,
  toISODateTime,
} from "@pikos/core";
import {
  addDays,
  addMinutes,
  differenceInCalendarDays,
  format,
  getHours,
  getMinutes,
  isSameDay,
  isWeekend,
  nextMonday,
  nextSaturday,
  startOfDay,
} from "date-fns";
import { Calendar, Pencil } from "lucide-react";
import { type RefObject, useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { FLOATING_GROUPED_CLASS } from "@/shared/components/floatingPanel";
import { propertyChipClass, useIsPropertyChip } from "@/shared/components/propertyChip";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { POPOVER_COLLISION_PADDING } from "@/shared/hooks/useBesideSide";
import { useMonthNav } from "@/shared/hooks/useMonthNav";
import { useNow } from "@/shared/hooks/useNow";
import { readTypedDate } from "@/shared/utils/readTypedDate";
import { scrollByWheel } from "@/shared/utils/scrollByWheel";

import { CAL_HEIGHT, MiniCalendar } from "./MiniCalendar";
import { type AnchoredOpen, PickerTrigger } from "./PickerTrigger";
import { rowValueClass, usePopoverRow, useRowPlacement } from "./popoverRow";
import { RowValueChevron } from "./RowValueChevron";
import { CARD_SEGMENT_CLASS, SEGMENT_TRACK_ON_CARD_CLASS, segmentClass } from "./segmented";
import { SettingsBlock, SettingsCard } from "./SettingsGroup";

/** The phone's When choices. This weekend is the coming Saturday, or today once the weekend has
 * begun; next week is the coming Monday, so a Monday gives the Monday after. */
const QUICK_PICKS: readonly (readonly [string, (today: Date) => Date])[] = [
  ["Today", (today) => today],
  ["Tomorrow", (today) => addDays(today, 1)],
  ["This weekend", (today) => (isWeekend(today) ? today : nextSaturday(today))],
  ["Next week", (today) => nextMonday(today)],
];

/** The space between the picker's cards. */
const CARD_GAP_CLASS = "mt-[calc(6px*var(--ui-text-scale,1))]";

const TIME_ROW_CLASS =
  "flex h-[calc(24px*var(--ui-text-scale,1))] w-full shrink-0 items-center rounded-sm px-[calc(8px*var(--ui-text-scale,1))] text-left text-base whitespace-nowrap tabular-nums transition-colors";

/** A chosen time fills as the chosen day does; the keyboard's place in the list takes the hover.
 *  The time the typed line reads is ringed, not filled, until Return sets it. */
function timeRowLook(isSelected: boolean, isFocused: boolean, isPreviewed: boolean): string {
  const ring = isPreviewed ? " ring-[1.5px] ring-action ring-inset" : "";
  if (isSelected) return `bg-action font-medium text-text-inverse${ring}`;
  if (isFocused) return `bg-surface-popover-hover text-foreground${ring}`;
  return `text-text-secondary hover:bg-surface-popover-hover hover:text-foreground${ring}`;
}

/** A key that types a character: it goes to the typed line from anywhere in the picker. Space
 *  stays with the button it presses. */
function isTypingKey(event: React.KeyboardEvent): boolean {
  return (
    event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey && !event.altKey
  );
}

/** A custom duration typed in place of its segment. */
const SEGMENT_FIELD_CLASS =
  "h-[calc(20px*var(--ui-text-scale,1))] w-[calc(64px*var(--ui-text-scale,1))] min-w-0 rounded-md bg-surface-raised px-[calc(6px*var(--ui-text-scale,1))] text-sm text-foreground outline-none placeholder:text-text-tertiary dark:placeholder:text-foreground/75 focus:ring-2 focus:ring-ring/40";

export interface DateTimePickerProps {
  /** Opened from a row's menu rather than from its own chip. */
  anchored?: AnchoredOpen;
  value: string | null;
  onChange: (iso: string | null) => void;
  /** End ISO 8601 datetime — duration is calculated as endValue − value. Optional — hides duration section if absent. */
  endValue?: string | null;
  /** Called when user picks a duration preset (sets the end ISO). Optional — hides duration section if absent. */
  onEndChange?: (iso: string | null) => void;
  isDone?: boolean;
  onClose?: () => void;
  side?: "bottom" | "right";
}

export function DateTimePicker({
  anchored,
  endValue,
  isDone = false,
  onChange: onChangeProp,
  onClose,
  onEndChange,
  side = "bottom",
  value,
}: DateTimePickerProps) {
  const { weekStart } = useAppSettings();
  function onChange(iso: string | null) {
    onChangeProp(iso);
    anchored?.onPicked?.();
  }

  const [ownOpen, setOwnOpen] = useState(false);
  const open = anchored !== undefined || ownOpen;
  const now = useNow();

  const parsedValue = value ? parseLocalISO(value) : null;
  const monthNav = useMonthNav(anchored ? (parsedValue ?? undefined) : undefined);

  const [customTimeEntry, setCustomTimeEntry] = useState<{
    hour24: number;
    minute: number;
    label: string;
  } | null>(null);

  const [focusedSlotIdx, setFocusedSlotIdx] = useState<number | null>(null);

  const [customTimeStr, setCustomTimeStr] = useState("");
  const [customDurationActive, setCustomDurationActive] = useState(false);
  const [customDurationStr, setCustomDurationStr] = useState("");
  const [endDatePopoverOpen, setEndDatePopoverOpen] = useState(false);
  const endMonthNav = useMonthNav();

  const timeListRef = useRef<HTMLDivElement>(null);
  const typedFieldRef = useRef<HTMLInputElement>(null);
  const typedReadsId = useId();

  const selectedDate = parsedValue ? startOfDay(parsedValue) : null;
  const selectedTime =
    value && !isAllDayIso(value) && parsedValue
      ? { hour24: getHours(parsedValue), minute: getMinutes(parsedValue) }
      : null;
  const typed = readTypedDate(customTimeStr, selectedDate ?? startOfDay(now), now);

  function handleOpenChange(next: boolean) {
    if (anchored) {
      if (!next) anchored.onClose();
      return;
    }

    if (next) {
      monthNav.reset(parsedValue ?? new Date());
      setCustomTimeEntry(null);
      setFocusedSlotIdx(null);
      setCustomTimeStr("");
      setCustomDurationActive(false);
      setCustomDurationStr("");
    } else {
      setFocusedSlotIdx(null);
      setCustomDurationActive(false);
    }
    setOwnOpen(next);
  }

  type DisplaySlot = TimeSlot & { isCustom?: true };

  const displayedSlots: DisplaySlot[] = (() => {
    if (!customTimeEntry) return TIME_SLOTS;
    const customMinutes = customTimeEntry.hour24 * 60 + customTimeEntry.minute;
    const insertAt = TIME_SLOTS.findIndex((slot) => slot.hour24 * 60 + slot.minute > customMinutes);
    const entry: DisplaySlot = { idx: -1, ...customTimeEntry, isCustom: true };
    if (insertAt === -1) return [...TIME_SLOTS, entry];
    return [...TIME_SLOTS.slice(0, insertAt), entry, ...TIME_SLOTS.slice(insertAt)];
  })();

  function scrollTimeListToSlot(hour24: number, minute: number) {
    setTimeout(() => {
      const el = timeListRef.current?.querySelector<HTMLElement>(
        `[data-h="${hour24}"][data-m="${minute}"]`
      );
      if (!el || !timeListRef.current) return;
      const list = timeListRef.current;
      list.scrollTop = el.offsetTop - list.clientHeight / 2 + el.clientHeight / 2;
    }, 0);
  }

  const scrollTargetHour = typed?.time?.hour24 ?? selectedTime?.hour24 ?? 8;
  const scrollTargetMinute = typed?.time?.minute ?? selectedTime?.minute ?? 0;

  useEffect(() => {
    if (!open) return;
    const id = setTimeout(() => {
      const el = timeListRef.current?.querySelector<HTMLElement>(
        `[data-h="${scrollTargetHour}"][data-m="${scrollTargetMinute}"]`
      );
      if (!el || !timeListRef.current) return;
      const list = timeListRef.current;
      list.scrollTop = el.offsetTop - list.clientHeight / 2 + el.clientHeight / 2;
    }, 0);
    return () => clearTimeout(id);
  }, [open, scrollTargetHour, scrollTargetMinute]);

  function setTimeListNode(node: HTMLDivElement | null) {
    timeListRef.current = node;
    const detachWheel = scrollByWheel(node);

    return () => {
      detachWheel?.();
      timeListRef.current = null;
    };
  }

  function selectDate(date: Date) {
    monthNav.reset(date);
    if (selectedTime) {
      onChange(toISODateTime(date, selectedTime.hour24, selectedTime.minute));
    } else {
      onChange(toISODateOnly(date));
    }
  }

  function quickPick(date: Date) {
    if (selectedTime) {
      onChange(toISODateTime(date, selectedTime.hour24, selectedTime.minute));
    } else {
      onChange(toISODateOnly(date));
    }
  }

  function applyTime(hour24: number, minute: number, keepCustomEntry = false) {
    setFocusedSlotIdx(null);
    if (!keepCustomEntry) setCustomTimeEntry(null);
    const date = selectedDate ?? startOfDay(new Date());
    onChange(toISODateTime(date, hour24, minute));
  }

  function handleSlotClick(slot: DisplaySlot) {
    const isCustomSlot =
      slot.isCustom === true &&
      customTimeEntry?.hour24 === slot.hour24 &&
      customTimeEntry?.minute === slot.minute;
    applyTime(slot.hour24, slot.minute, isCustomSlot);
  }

  function clearTime() {
    setCustomTimeEntry(null);
    if (selectedDate) onChange(toISODateOnly(selectedDate));
  }

  function applyTypedInput() {
    setCustomTimeStr("");
    if (!typed) return;

    monthNav.reset(typed.day);
    if (typed.time) {
      applyTypedTime(typed.day, typed.time.hour24, typed.time.minute);
    } else {
      setCustomTimeEntry(null);
      onChange(toISODateOnly(typed.day));
    }
  }

  function sendTypingToField(event: React.KeyboardEvent) {
    const field = typedFieldRef.current;
    const isInField = event.target instanceof HTMLInputElement;
    if (!field || isInField || !isTypingKey(event)) return;

    event.preventDefault();
    setCustomTimeStr((current) => current + event.key);
    field.focus();
  }

  function applyTypedTime(date: Date, hour24: number, minute: number) {
    const isPresetSlot = TIME_SLOTS.some(
      (slot) => slot.hour24 === hour24 && slot.minute === minute
    );
    setFocusedSlotIdx(null);
    setCustomTimeEntry(
      isPresetSlot ? null : { hour24, label: formatClockTime(hour24, minute), minute }
    );
    onChange(toISODateTime(date, hour24, minute));
    scrollTimeListToSlot(hour24, minute);
  }

  function handleTimeListKeyDown(event: React.KeyboardEvent) {
    const maxIdx = displayedSlots.length - 1;
    const selectedSlotIdx = selectedTime
      ? displayedSlots.findIndex(
          (slot) => slot.hour24 === selectedTime.hour24 && slot.minute === selectedTime.minute
        )
      : -1;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      const fromIdx = focusedSlotIdx ?? (selectedSlotIdx !== -1 ? selectedSlotIdx : 63);
      const nextIdx = Math.min(fromIdx + 1, maxIdx);
      setFocusedSlotIdx(nextIdx);
      const slot = displayedSlots[nextIdx];
      if (slot) scrollTimeListToSlot(slot.hour24, slot.minute);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const fromIdx = focusedSlotIdx ?? (selectedSlotIdx !== -1 ? selectedSlotIdx : 65);
      const nextIdx = Math.max(fromIdx - 1, 0);
      setFocusedSlotIdx(nextIdx);
      const slot = displayedSlots[nextIdx];
      if (slot) scrollTimeListToSlot(slot.hour24, slot.minute);
    } else if (event.key === "Enter" && focusedSlotIdx !== null) {
      event.preventDefault();
      const slot = displayedSlots[focusedSlotIdx];
      if (slot) handleSlotClick(slot);
    }
  }

  function selectDuration(minutes: number | null) {
    if (!onEndChange) return;
    if (minutes === null) {
      onEndChange(null);
      return;
    }
    const startDate = value ? parseLocalISO(value) : null;
    if (!startDate || isAllDayIso(value!)) return;
    const endDate = addMinutes(startDate, minutes);
    onEndChange(toISODateTime(endDate, getHours(endDate), getMinutes(endDate)));
  }

  function applyCustomDuration() {
    const trimmed = customDurationStr.trim();
    if (trimmed === "") {
      selectDuration(null);
    } else {
      const parsed = parseCustomDurationStr(trimmed);
      if (parsed !== null) selectDuration(parsed);
    }
    setCustomDurationActive(false);
    setCustomDurationStr("");
  }

  function selectEndDays(days: number | null) {
    if (!onEndChange) return;
    if (!selectedDate) return;
    if (days === null || days <= 1) {
      onEndChange(null);
      return;
    }
    onEndChange(toISODateOnly(addDays(selectedDate, days - 1)));
  }

  function selectEndDate(date: Date) {
    if (!onEndChange || !selectedDate) return;
    if (date <= selectedDate) {
      onEndChange(null);
      return;
    }
    onEndChange(toISODateOnly(date));
  }

  function handleClearAll() {
    onChange(null);
    handleOpenChange(false);
  }

  const hasDate = value !== null;
  const asChip = useIsPropertyChip();
  const {
    isNow,
    isOverdue,
    label: triggerLabel,
  } = value
    ? formatTriggerLabel(value, endValue, isDone, now)
    : { isNow: false, isOverdue: false, label: "No date" };

  const durationMinutes =
    value && !isAllDayIso(value) && endValue && !isAllDayIso(endValue)
      ? Math.round((parseLocalISO(endValue).getTime() - parseLocalISO(value).getTime()) / 60000)
      : null;

  const endTimeLabel =
    selectedTime !== null && durationMinutes != null && durationMinutes > 0
      ? computeEndTimeLabel(selectedTime.hour24, selectedTime.minute, durationMinutes)
      : null;

  const isCustomDuration =
    durationMinutes != null &&
    !DURATION_PRESETS.some((preset) => preset.minutes === durationMinutes);

  const showDurationSection = onEndChange !== undefined && selectedTime !== null;

  const showEndDateSection = onEndChange !== undefined && hasDate && selectedTime === null;

  const endDate =
    endValue && isAllDayIso(endValue) && selectedDate ? parseLocalISO(endValue) : null;
  const spanDays =
    endDate && selectedDate ? differenceInCalendarDays(endDate, selectedDate) + 1 : 1;
  const isCustomSpan = spanDays > 1 && !DAYS_PRESETS.some((preset) => preset.days === spanDays);

  const row = usePopoverRow();
  const { measureContent, side: contentSide, sideOffset } = useRowPlacement(side);

  const trigger = (
    <button
      aria-label={hasDate ? `Scheduled: ${triggerLabel}` : "Set schedule"}
      className={cn(
        row
          ? rowValueClass(hasDate)
          : asChip
            ? propertyChipClass(hasDate)
            : "inline-flex shrink-0 items-center gap-1 rounded text-sm whitespace-nowrap focus-ring transition-colors",
        isOverdue
          ? "text-overdue hover:text-overdue"
          : isNow
            ? "text-now hover:text-now"
            : !row &&
              (hasDate
                ? "text-muted-foreground hover:text-foreground"
                : "text-subtle hover:text-muted-foreground")
      )}
    >
      {!row && <Calendar aria-hidden="true" size={13} />}
      {(hasDate || !asChip) && <span className={cn(row && "truncate")}>{triggerLabel}</span>}
      {row && <RowValueChevron />}
    </button>
  );

  return (
    <Popover onOpenChange={handleOpenChange} open={open}>
      <PickerTrigger anchored={anchored}>{trigger}</PickerTrigger>
      {/* After the trigger, which claims the anchor on its first commit and then remounts. */}
      {row && <PopoverAnchor virtualRef={row as RefObject<HTMLElement>} />}

      <PopoverContent
        align="start"
        aria-label="Schedule picker"
        className={cn(
          FLOATING_GROUPED_CLASS,
          "max-h-(--radix-popover-content-available-height) w-[calc(368px*var(--ui-text-scale,1))] overflow-y-auto"
        )}
        collisionPadding={POPOVER_COLLISION_PADDING}
        onKeyDown={sendTypingToField}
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
        <div className="flex items-center gap-[calc(8px*var(--ui-text-scale,1))] px-[calc(2px*var(--ui-text-scale,1))] pt-[calc(2px*var(--ui-text-scale,1))]">
          <div
            aria-label="Quick dates"
            className={cn(SEGMENT_TRACK_ON_CARD_CLASS, "flex-1")}
            role="group"
          >
            {QUICK_PICKS.map(([label, resolve]) => {
              const pickDate = resolve(startOfDay(now));
              const isActive = selectedDate !== null && isSameDay(selectedDate, pickDate);
              return (
                <button
                  aria-pressed={isActive}
                  className={cn(segmentClass(isActive), CARD_SEGMENT_CLASS)}
                  key={label}
                  onClick={() => quickPick(pickDate)}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {hasDate && (
            <Button
              className="px-[calc(6px*var(--ui-text-scale,1))]"
              onClick={handleClearAll}
              variant="ghost"
            >
              No date
            </Button>
          )}
        </div>

        <SettingsCard className={cn(CARD_GAP_CLASS, "flex")} dense>
          <div className="min-w-0 flex-1 pt-[calc(8px*var(--ui-text-scale,1))] pr-[calc(8px*var(--ui-text-scale,1))] pb-[calc(6px*var(--ui-text-scale,1))] pl-[calc(10px*var(--ui-text-scale,1))]">
            <div style={{ height: CAL_HEIGHT }}>
              <MiniCalendar
                month={typed ? typed.day.getMonth() : monthNav.month}
                onNext={monthNav.next}
                onPrev={monthNav.prev}
                onSelect={selectDate}
                ringedDate={typed?.day ?? null}
                selectedDate={selectedDate}
                weekStartsOn={weekStart}
                year={typed ? typed.day.getFullYear() : monthNav.year}
              />
            </div>
          </div>

          {/* Out of flow, so the month alone sets the card's height. */}
          <div className="relative w-[calc(104px*var(--ui-text-scale,1))] shrink-0 border-l border-border-hairline">
            <div className="absolute inset-0 flex flex-col px-[calc(4px*var(--ui-text-scale,1))] py-[calc(6px*var(--ui-text-scale,1))]">
              <button
                aria-label="All day, no specific time"
                aria-pressed={selectedTime === null}
                className={cn(
                  TIME_ROW_CLASS,
                  "mb-[calc(2px*var(--ui-text-scale,1))]",
                  timeRowLook(selectedTime === null, false, typed !== null && typed.time === null)
                )}
                onClick={clearTime}
              >
                All day
              </button>

              <div
                aria-label="Select start time"
                // eslint-disable-next-line pikos/no-bare-outline-none -- the time list highlights its focused slot instead of ringing the list
                className="min-h-0 flex-1 overflow-y-auto rounded-sm mask-b-from-80% pb-6 focus:outline-none"
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    setFocusedSlotIdx(null);
                  }
                }}
                onFocus={() => {
                  if (focusedSlotIdx === null) {
                    const selIdx = selectedTime
                      ? displayedSlots.findIndex(
                          (slot) =>
                            slot.hour24 === selectedTime.hour24 &&
                            slot.minute === selectedTime.minute
                        )
                      : -1;
                    setFocusedSlotIdx(selIdx !== -1 ? selIdx : 32);
                  }
                }}
                onKeyDown={handleTimeListKeyDown}
                ref={setTimeListNode}
                role="listbox"
                tabIndex={0}
              >
                {displayedSlots.map((slot, displayIdx) => {
                  const isSelected =
                    selectedTime !== null &&
                    selectedTime.hour24 === slot.hour24 &&
                    selectedTime.minute === slot.minute;
                  return (
                    <button
                      aria-selected={isSelected}
                      className={cn(
                        TIME_ROW_CLASS,
                        timeRowLook(
                          isSelected,
                          focusedSlotIdx === displayIdx,
                          typed?.time?.hour24 === slot.hour24 && typed.time.minute === slot.minute
                        )
                      )}
                      data-h={slot.hour24}
                      data-m={slot.minute}
                      key={slot.isCustom ? `custom-${slot.hour24}-${slot.minute}` : slot.idx}
                      onClick={() => handleSlotClick(slot)}
                      role="option"
                      tabIndex={-1}
                    >
                      {slot.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </SettingsCard>

        {showDurationSection && (
          <SettingsCard className={CARD_GAP_CLASS} dense>
            <SettingsBlock dense>
              <SpanHeader
                label="Duration"
                summary={
                  endTimeLabel !== null && selectedTime !== null
                    ? [formatClockTime(selectedTime.hour24, selectedTime.minute), endTimeLabel]
                    : null
                }
              />
              <div aria-label="Duration" className={SEGMENT_TRACK_ON_CARD_CLASS} role="group">
                {DURATION_PRESETS.map(({ label, minutes }) => {
                  const isActive = durationMinutes === minutes;
                  return (
                    <button
                      aria-label={`Duration: ${label}`}
                      aria-pressed={isActive}
                      className={cn(segmentClass(isActive), CARD_SEGMENT_CLASS)}
                      key={minutes}
                      onClick={() => selectDuration(isActive ? null : minutes)}
                    >
                      {label}
                    </button>
                  );
                })}

                {customDurationActive ? (
                  <input
                    autoCapitalize="off"
                    autoComplete="off"
                    autoCorrect="off"
                    autoFocus
                    className={SEGMENT_FIELD_CLASS}
                    inputMode="text"
                    onBlur={applyCustomDuration}
                    onChange={(event) => setCustomDurationStr(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        applyCustomDuration();
                      }
                      if (event.key === "Escape") {
                        setCustomDurationActive(false);
                        setCustomDurationStr("");
                      }
                    }}
                    placeholder="1h 30m"
                    type="text"
                    value={customDurationStr}
                  />
                ) : (
                  <button
                    aria-label={
                      isCustomDuration && durationMinutes != null
                        ? `Edit custom duration (${formatDurationLabel(durationMinutes)})`
                        : "Set custom duration"
                    }
                    aria-pressed={isCustomDuration}
                    className={cn(segmentClass(isCustomDuration), CARD_SEGMENT_CLASS)}
                    onClick={() => {
                      setCustomDurationStr(
                        durationMinutes != null && isCustomDuration ? String(durationMinutes) : ""
                      );
                      setCustomDurationActive(true);
                    }}
                  >
                    {isCustomDuration && durationMinutes != null
                      ? formatDurationLabel(durationMinutes)
                      : "Custom"}
                    <Pencil aria-hidden="true" size={10} />
                  </button>
                )}
              </div>
            </SettingsBlock>
          </SettingsCard>
        )}

        {showEndDateSection && (
          <SettingsCard className={CARD_GAP_CLASS} dense>
            <SettingsBlock dense>
              <SpanHeader
                label="Lasts"
                summary={
                  selectedDate && spanDays > 1 && endDate
                    ? [format(selectedDate, "MMM d"), format(endDate, "MMM d")]
                    : null
                }
              />
              <div aria-label="Lasts" className={SEGMENT_TRACK_ON_CARD_CLASS} role="group">
                {DAYS_PRESETS.map(({ days, label }) => {
                  const isActive = spanDays === days;
                  return (
                    <button
                      aria-label={`Lasts ${label}`}
                      aria-pressed={isActive}
                      className={cn(segmentClass(isActive), CARD_SEGMENT_CLASS)}
                      key={days}
                      onClick={() => selectEndDays(isActive ? null : days)}
                    >
                      {label}
                    </button>
                  );
                })}

                <Popover
                  onOpenChange={(next) => {
                    if (next) endMonthNav.reset(endDate ?? selectedDate ?? new Date());
                    setEndDatePopoverOpen(next);
                  }}
                  open={endDatePopoverOpen}
                >
                  <PopoverTrigger asChild>
                    <button
                      aria-label={
                        isCustomSpan
                          ? `Edit custom end date (${spanDays}d)`
                          : "Pick a custom end date"
                      }
                      aria-pressed={isCustomSpan}
                      className={cn(segmentClass(isCustomSpan), CARD_SEGMENT_CLASS)}
                    >
                      {isCustomSpan ? `${spanDays}d` : "Custom"}
                      <Pencil aria-hidden="true" size={10} />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    align="start"
                    className="w-[calc(260px*var(--ui-text-scale,1))] p-3"
                    collisionPadding={POPOVER_COLLISION_PADDING}
                    side="bottom"
                    sideOffset={4}
                  >
                    <MiniCalendar
                      month={endMonthNav.month}
                      onNext={endMonthNav.next}
                      onPrev={endMonthNav.prev}
                      onSelect={(date) => {
                        selectEndDate(date);
                        setEndDatePopoverOpen(false);
                      }}
                      selectedDate={endDate}
                      weekStartsOn={weekStart}
                      year={endMonthNav.year}
                    />
                  </PopoverContent>
                </Popover>
              </div>
            </SettingsBlock>
          </SettingsCard>
        )}

        <SettingsCard
          className={cn(
            CARD_GAP_CLASS,
            "flex items-center focus-within:ring-2 focus-within:ring-ring/40"
          )}
          dense
        >
          <input
            aria-describedby={typedReadsId}
            aria-label="Type a date"
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            className="block h-[calc(28px*var(--ui-text-scale,1))] min-w-0 flex-1 cursor-text border-0 bg-transparent px-[calc(10px*var(--ui-text-scale,1))] text-base text-foreground outline-none placeholder:text-text-tertiary"
            onBlur={applyTypedInput}
            onChange={(event) => setCustomTimeStr(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                applyTypedInput();
              }
              if (event.key === "Escape") setCustomTimeStr("");
            }}
            placeholder="Type a date, like Fri 3pm"
            ref={typedFieldRef}
            type="text"
            value={customTimeStr}
          />
          <span
            className="shrink-0 text-sm whitespace-nowrap text-text-secondary tabular-nums"
            id={typedReadsId}
          >
            {typed && (
              <span className="pr-[calc(10px*var(--ui-text-scale,1))]">
                {formatDayAndTime(typed.day, typed.time)}
                <span
                  aria-hidden
                  className="ml-[calc(4px*var(--ui-text-scale,1))] text-text-tertiary"
                >
                  ↵
                </span>
              </span>
            )}
          </span>
        </SettingsCard>
      </PopoverContent>
      {/* Out of the picker: a live region inside it keeps it on screen after it closes. */}
      <span aria-live="polite" className="sr-only">
        {open && typed ? formatDayAndTime(typed.day, typed.time) : ""}
      </span>
    </Popover>
  );
}

/** A span's card header: its name, then where the span runs from and to. */
function SpanHeader({ label, summary }: { label: string; summary: [string, string] | null }) {
  return (
    <div className="mb-[calc(6px*var(--ui-text-scale,1))] flex items-center justify-between gap-[12px]">
      <span className="text-base text-foreground">{label}</span>
      {summary && (
        <span className="text-sm whitespace-nowrap text-text-tertiary tabular-nums">
          {summary[0]}
          <span>–</span>
          {summary[1]}
        </span>
      )}
    </div>
  );
}
