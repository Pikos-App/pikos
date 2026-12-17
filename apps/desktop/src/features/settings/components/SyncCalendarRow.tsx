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
  const isHealthy = dot.state === "active";
  const statusText =
    isHealthy && lastSynced ? lastSynced : [dot.label, lastSynced].filter(Boolean).join(" · ");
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
    <div className="flex items-center gap-2.5 py-2">
      <Switch
        aria-label={`Sync ${calendar.displayName}`}
        checked={calendar.enabled}
        onCheckedChange={toggle}
        size="sm"
      />

      <div className="relative">
        <button
          aria-label={`Colour for ${calendar.displayName}`}
          className="size-3 shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
                  className="size-4 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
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

      <span className="min-w-0 flex-1 truncate text-sm">{calendar.displayName}</span>

      {calendar.enabled && (
        <span className="shrink-0 text-xs text-muted-foreground">{statusText}</span>
      )}

      {calendar.enabled && (
        <SyncStatusDot label={`${calendar.displayName}: ${dot.label}`} state={dot.state} />
      )}

      <ConfirmDialog
        confirmLabel="Turn on"
        description={`You kept ${kept} ${kept === 1 ? "page" : "pages"} when this calendar was off. Turning it back on takes back their title, time, and folder. Anything you wrote on them stays.`}
        onConfirm={() => {
          setConfirmOpen(false);
          onToggle(true);
        }}
        onOpenChange={setConfirmOpen}
        open={confirmOpen}
        title={`Turn ${calendar.displayName} back on?`}
      />

      <ConfirmDialog
        confirmLabel="Turn off"
        description="Its events leave Pikos until you turn it back on. Anything you've changed stays."
        onConfirm={() => {
          setConfirmOffOpen(false);
          onToggle(false);
        }}
        onOpenChange={setConfirmOffOpen}
        open={confirmOffOpen}
        title={`Turn ${calendar.displayName} off?`}
      />
    </div>
  );
}
