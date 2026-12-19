import type { CalendarSyncResult, SyncCalendar } from "@pikos/core";
import { calendarSyncDot, currentPaletteColor, PALETTE_COLORS } from "@pikos/core";
import { formatDistanceToNow } from "date-fns";
import { useState } from "react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { FLOATING_CLASS } from "@/shared/components/floatingPanel";
import { useNow } from "@/shared/hooks/useNow";

import { SyncStatusDot } from "./SyncStatusDot";

interface SyncCalendarRowProps {
  calendar: SyncCalendar;
  lastResult?: CalendarSyncResult["status"] | undefined;
  onToggle: (enabled: boolean) => void;
  onRecolor: (color: string) => void;
}

export function SyncCalendarRow({
  calendar,
  lastResult,
  onRecolor,
  onToggle,
}: SyncCalendarRowProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmOffOpen, setConfirmOffOpen] = useState(false);
  const now = useNow();
  const dot = calendarSyncDot(calendar, lastResult, now);
  const lastSynced =
    calendar.lastSyncedAt &&
    `synced ${formatDistanceToNow(new Date(calendar.lastSyncedAt), { addSuffix: true })}`;
  // A healthy calendar says nothing here: its account's row says when the account last synced, once.
  const showsStatus = calendar.enabled && dot.state !== "active";
  const statusText = [dot.label, lastSynced].filter(Boolean).join(" · ");
  const swatch = currentPaletteColor(calendar.color) ?? "var(--text-tertiary)";
  const kept = calendar.detachedPages;

  // Both directions move the user's work, and a switch advertises neither. ON overwrites what they
  // changed while the calendar was off, and the page-level banner says the opposite ("a regular page
  // you can edit"), so it asks when pages are waiting to be reclaimed. OFF is a sync teardown, not a
  // visibility toggle: it hard-deletes every mirror the user never actioned, so it always asks.
  function toggle(next: boolean) {
    if (!next) {
      setConfirmOffOpen(true);
      return;
    }
    if (kept > 0) {
      setConfirmOpen(true);
      return;
    }
    onToggle(next);
  }

  return (
    <div
      className="relative flex min-h-[calc(34px*var(--ui-text-scale,1))] items-center gap-[16px] py-[6px] pr-[calc(14px*var(--ui-text-scale,1))] pl-[calc(16px*var(--ui-text-scale,1))]"
      data-settings-row
    >
      <div className="relative flex shrink-0">
        <button
          aria-label={`Colour for ${calendar.displayName}`}
          className="mx-[3px] size-[10px] shrink-0 rounded-sm focus-ring"
          onClick={() => setPickerOpen((o) => !o)}
          style={{ backgroundColor: swatch }}
        />
        {pickerOpen && (
          <>
            <button
              aria-hidden
              className="fixed inset-0 z-10 cursor-default"
              onClick={() => setPickerOpen(false)}
              tabIndex={-1}
            />
            <div
              className={cn(
                "absolute top-5 left-0 z-20 grid grid-cols-8 gap-1.5 p-2",
                FLOATING_CLASS
              )}
            >
              {PALETTE_COLORS.map(({ label, value }) => (
                <button
                  aria-label={label}
                  className="size-4 rounded-full focus-ring"
                  key={value}
                  onClick={() => {
                    onRecolor(value);
                    setPickerOpen(false);
                  }}
                  style={{ backgroundColor: value }}
                />
              ))}
            </div>
          </>
        )}
      </div>

      <span
        className={cn(
          "min-w-0 flex-1 truncate text-base",
          calendar.enabled ? "text-foreground" : "text-text-secondary"
        )}
      >
        {calendar.displayName}
      </span>

      <div className="flex shrink-0 items-center gap-[10px]">
        {showsStatus && <span className="text-sm text-text-tertiary">{statusText}</span>}
        {showsStatus && (
          <SyncStatusDot label={`${calendar.displayName}: ${dot.label}`} state={dot.state} />
        )}
        <Switch
          aria-label={`Sync ${calendar.displayName}`}
          checked={calendar.enabled}
          onCheckedChange={toggle}
        />
      </div>

      <ConfirmDialog
        action={{
          label: "Turn on",
          onSelect: () => {
            setConfirmOpen(false);
            onToggle(true);
          },
        }}
        description={`You kept ${kept} ${kept === 1 ? "page" : "pages"} when this calendar was off. Turning it back on takes back their title, time, and folder. Anything you wrote on them stays.`}
        onOpenChange={setConfirmOpen}
        open={confirmOpen}
        title={`Turn ${calendar.displayName} back on?`}
      />

      <ConfirmDialog
        action={{
          label: "Turn off",
          onSelect: () => {
            setConfirmOffOpen(false);
            onToggle(false);
          },
        }}
        description="Its events leave Pikos until you turn it back on. Anything you’ve changed stays."
        onOpenChange={setConfirmOffOpen}
        open={confirmOffOpen}
        title={`Turn ${calendar.displayName} off?`}
      />
    </div>
  );
}
