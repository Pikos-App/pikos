import type { TimeSlot } from "@pikos/core";
import {
  computeEndTimeLabel,
  DAYS_PRESETS,
  DURATION_PRESETS,
  formatClockTime,
  formatDurationLabel,
  formatTriggerLabel,
  isAllDayIso,
  parseCustomDurationStr,
  parseCustomTimeStr,
  parseInput,
  parseLocalISO,
  type ParseResult,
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
import { useEffect, useRef, useState } from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { propertyChipClass, useIsPropertyChip } from "@/shared/components/propertyChip";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { useMonthNav } from "@/shared/hooks/useMonthNav";
import { useNow } from "@/shared/hooks/useNow";

import { CAL_HEIGHT, MiniCalendar } from "./MiniCalendar";

/** The phone's When choices. This weekend is the coming Saturday, or today once the weekend has
 * begun; next week is the coming Monday, so a Monday gives the Monday after. */
const QUICK_PICKS: readonly (readonly [string, (today: Date) => Date])[] = [
  ["Today", (today) => today],
  ["Tomorrow", (today) => addDays(today, 1)],
  ["This weekend", (today) => (isWeekend(today) ? today : nextSaturday(today))],
  ["Next week", (today) => nextMonday(today)],
];

function startOf(result: ParseResult): string | undefined {
  return result.type === "finite" ? result.inputs[0]?.scheduledStart : result.input.scheduledStart;
}

export interface DateTimePickerProps {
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
  endValue,
  isDone = false,
  onChange,
  onClose,
  onEndChange,
  side = "bottom",
  value,
}: DateTimePickerProps) {
  const { weekStart } = useAppSettings();
  const [open, setOpen] = useState(false);
  const now = useNow();

  const monthNav = useMonthNav();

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

  const parsedValue = value ? parseLocalISO(value) : null;
  const selectedDate = parsedValue ? startOfDay(parsedValue) : null;
  const selectedTime =
    value && !isAllDayIso(value) && parsedValue
      ? { hour24: getHours(parsedValue), minute: getMinutes(parsedValue) }
      : null;

  function handleOpenChange(next: boolean) {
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
    setOpen(next);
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

  const scrollTargetHour = selectedTime?.hour24 ?? 8;
  const scrollTargetMinute = selectedTime?.minute ?? 0;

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

  // A native non-passive listener is required: React's onWheel is passive, and when this popover
  // opens from a modal Dialog (Quick Add) react-remove-scroll's wheel lock blocks native scrolling
  // of content portaled outside the dialog. Attached via a callback ref, not an effect, because
  // Radix mounts the popover content a tick after `open` flips and an effect would read null.
  // Scrolling the list ourselves gives one consistent scroll in every context.

  const detachWheel = useRef<(() => void) | null>(null);

  function setTimeListNode(node: HTMLDivElement | null) {
    timeListRef.current = node;
    detachWheel.current?.();
    detachWheel.current = null;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      if (node.scrollHeight <= node.clientHeight) return;
      event.preventDefault();
      node.scrollTop += event.deltaY;
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    detachWheel.current = () => node.removeEventListener("wheel", onWheel);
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

  /** A bare time lands on the picked day; anything else is read as Quick Add reads a date, so
   * "fri 3pm" moves the day and the time together, as the phone's typed line does. */
  function applyTypedInput() {
    const typed = customTimeStr.trim();
    setCustomTimeStr("");
    if (!typed) return;

    const time = parseCustomTimeStr(typed);
    if (time) {
      applyTypedTime(selectedDate ?? startOfDay(new Date()), time.hour24, time.minute);
      return;
    }

    const typedStart = startOf(parseInput(typed, now));
    if (!typedStart) return;

    const start = parseLocalISO(typedStart);
    monthNav.reset(start);
    if (isAllDayIso(typedStart)) {
      setCustomTimeEntry(null);
      onChange(typedStart);
    } else {
      applyTypedTime(startOfDay(start), getHours(start), getMinutes(start));
    }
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
    setOpen(false);
  }

  const hasDate = value !== null;
  const asChip = useIsPropertyChip();
  const {
    isDueSoon,
    isPast,
    label: triggerLabel,
  } = value
    ? formatTriggerLabel(value, endValue, isDone)
    : { isDueSoon: false, isPast: false, label: "No date" };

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

  return (
    <Popover onOpenChange={handleOpenChange} open={open}>
      <PopoverTrigger asChild>
        <button
          aria-label={hasDate ? `Scheduled: ${triggerLabel}` : "Set schedule"}
          className={cn(
            asChip
              ? propertyChipClass(hasDate)
              : "inline-flex shrink-0 items-center gap-1 rounded text-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            isPast
              ? "text-status-overdue hover:text-status-overdue"
              : isDueSoon
                ? "text-due-soon hover:text-due-soon"
                : hasDate
                  ? "text-muted-foreground hover:text-foreground"
                  : "text-subtle hover:text-muted-foreground"
          )}
        >
          <Calendar aria-hidden="true" size={13} />
          {(hasDate || !asChip) && <span>{triggerLabel}</span>}
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="start"
        aria-label="Schedule picker"
        className="w-[calc(380px*var(--ui-text-scale,1))] p-0"
        side={side}
        {...(onClose && {
          onCloseAutoFocus: (e: Event) => {
            e.preventDefault();
            onClose();
          },
        })}
      >
        <div className="p-3">
          <div className="flex w-full items-start justify-between">
            <div className="mb-3 flex items-center gap-0.5 text-xs">
              {QUICK_PICKS.map(([label, resolve], idx) => {
                const pickDate = resolve(startOfDay(now));
                const isActive = selectedDate !== null && isSameDay(selectedDate, pickDate);
                return (
                  <span className="flex items-center" key={label}>
                    {idx > 0 && (
                      <span aria-hidden="true" className="mx-1.5 text-muted-foreground/25">
                        ·
                      </span>
                    )}
                    <button
                      className={cn(
                        "transition-colors",
                        isActive ? "font-medium text-action" : "text-subtle hover:text-foreground"
                      )}
                      onClick={() => quickPick(pickDate)}
                    >
                      {label}
                    </button>
                  </span>
                );
              })}
            </div>
            {hasDate && (
              <button
                className="text-xs text-subtle hover:text-foreground"
                onClick={handleClearAll}
              >
                No date
              </button>
            )}
          </div>

          <div className="flex items-start gap-3" style={{ height: CAL_HEIGHT }}>
            <div className="min-w-0 flex-1">
              <MiniCalendar
                month={monthNav.month}
                onNext={monthNav.next}
                onPrev={monthNav.prev}
                onSelect={selectDate}
                selectedDate={selectedDate}
                weekStartsOn={weekStart}
                year={monthNav.year}
              />
            </div>

            <div
              className="flex w-[calc(8rem*var(--ui-text-scale,1))] shrink-0 flex-col gap-1.5 border-l border-border/40 pl-3"
              style={{ height: CAL_HEIGHT }}
            >
              <button
                aria-label="All day, no specific time"
                className={cn(
                  "self-start text-xs transition-colors",
                  selectedTime === null
                    ? "font-medium text-action"
                    : "text-subtle hover:text-foreground"
                )}
                onClick={clearTime}
              >
                All day
              </button>

              <div
                aria-label="Select start time"
                // eslint-disable-next-line pikos/no-bare-outline-none -- the time list highlights its focused slot instead of ringing the list
                className="min-h-0 flex-1 overflow-y-auto rounded-sm mask-b-from-80% pb-6 focus:outline-none [&::-webkit-scrollbar]:hidden"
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
                  const isFocused = focusedSlotIdx === displayIdx;
                  return (
                    <button
                      aria-selected={isSelected}
                      className={cn(
                        "flex w-full rounded px-1.5 py-[3px] text-left text-xs transition-colors",
                        isSelected
                          ? "font-medium text-action"
                          : isFocused
                            ? "bg-accent text-foreground"
                            : "text-subtle hover:text-foreground"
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

          <input
            aria-label="Type a date"
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            className="mt-2 w-full cursor-text border-none bg-transparent px-0.5 py-1 text-xs text-foreground/80 outline-none placeholder:text-subtle"
            onBlur={applyTypedInput}
            onChange={(event) => setCustomTimeStr(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                applyTypedInput();
              }
              if (event.key === "Escape") setCustomTimeStr("");
            }}
            placeholder="or type a date, like fri 3pm"
            type="text"
            value={customTimeStr}
          />
        </div>

        {showDurationSection && (
          <div className="border-t border-border/60 px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {DURATION_PRESETS.map(({ label, minutes }) => {
                const isActive = durationMinutes === minutes;
                return (
                  <button
                    aria-label={`Duration: ${label}`}
                    aria-pressed={isActive}
                    className={cn(
                      "rounded px-1.5 py-0.5 text-xs transition-colors",
                      isActive ? "font-medium text-action" : "text-subtle hover:text-foreground"
                    )}
                    key={minutes}
                    onClick={() => selectDuration(isActive ? null : minutes)}
                  >
                    {label}
                  </button>
                );
              })}

              <div className="flex w-[calc(5rem*var(--ui-text-scale,1))] shrink-0 items-center whitespace-nowrap">
                {customDurationActive ? (
                  <input
                    autoCapitalize="off"
                    autoComplete="off"
                    autoCorrect="off"
                    autoFocus
                    className="h-[calc(1.5rem*var(--ui-text-scale,1))] w-full cursor-text border-none bg-transparent px-0.5 text-xs text-foreground/80 outline-none placeholder:text-subtle"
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
                    className={cn(
                      "group inline-flex h-[calc(1.5rem*var(--ui-text-scale,1))] w-full items-center gap-1 rounded px-1.5 text-xs transition-colors",
                      isCustomDuration
                        ? "font-medium text-action"
                        : "text-subtle hover:text-foreground"
                    )}
                    onClick={() => {
                      setCustomDurationStr(
                        durationMinutes != null && isCustomDuration ? String(durationMinutes) : ""
                      );
                      setCustomDurationActive(true);
                    }}
                  >
                    <span>
                      {isCustomDuration && durationMinutes != null
                        ? formatDurationLabel(durationMinutes)
                        : "Custom"}
                    </span>
                    <Pencil
                      aria-hidden="true"
                      className="text-muted-foreground/60 transition-opacity group-hover:text-foreground"
                      size={10}
                    />
                  </button>
                )}
              </div>

              {endTimeLabel !== null && selectedTime !== null && (
                <p className="ml-auto text-xs text-foreground/60">
                  {formatClockTime(selectedTime.hour24, selectedTime.minute)}
                  <span className="mx-1 text-subtle">→</span>
                  {endTimeLabel}
                </p>
              )}
            </div>
          </div>
        )}

        {showEndDateSection && (
          <div className="border-t border-border/60 px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {DAYS_PRESETS.map(({ days, label }) => {
                const isActive = spanDays === days;
                return (
                  <button
                    aria-label={`Ends in ${label}`}
                    aria-pressed={isActive}
                    className={cn(
                      "rounded px-1.5 py-0.5 text-xs transition-colors",
                      isActive ? "font-medium text-action" : "text-subtle hover:text-foreground"
                    )}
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
                    className={cn(
                      "group inline-flex h-[calc(1.5rem*var(--ui-text-scale,1))] shrink-0 items-center gap-1 rounded px-1.5 text-xs transition-colors",
                      isCustomSpan ? "font-medium text-action" : "text-subtle hover:text-foreground"
                    )}
                  >
                    <span>{isCustomSpan ? `${spanDays}d` : "Custom"}</span>
                    <Pencil
                      aria-hidden="true"
                      className="text-muted-foreground/60 transition-opacity group-hover:text-foreground"
                      size={10}
                    />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  align="start"
                  className="w-[calc(260px*var(--ui-text-scale,1))] p-3"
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

              {selectedDate && spanDays > 1 && endDate && (
                <p className="ml-auto text-xs text-foreground/60">
                  {format(selectedDate, "MMM d")}
                  <span className="mx-1 text-subtle">→</span>
                  {format(endDate, "MMM d")}
                </p>
              )}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
