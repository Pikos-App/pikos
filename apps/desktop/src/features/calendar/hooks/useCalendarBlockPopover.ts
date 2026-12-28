import { CLICK_DELAY } from "@pikos/core";
import { useEffect, useRef, useState } from "react";

import { useUI } from "@/shared/context/UIContext";
import { handOverPendingEdits } from "@/shared/pendingWrites";

export interface UseCalendarBlockPopoverOptions {
  /** Opens the popover on mount, or when this later flips to true. */
  autoOpenPopover?: boolean | undefined;
  /** The auto-opened popover closed, by any path: drawn again, the block must not reopen it. */
  onAutoOpenConsumed?: (() => void) | undefined;
  /** It closed by Escape or an outside click, rather than by an action on the page. */
  onAutoOpenDismissed?: (() => void) | undefined;
  onDoubleClick: () => void;
}

export interface UseCalendarBlockPopoverResult {
  popoverOpen: boolean;
  setPopoverOpen: (open: boolean) => void;
  /** For Radix's own open changes, whose closes are dismissals. */
  handlePopoverOpenChange: (open: boolean) => void;
  handleClick: (e: React.MouseEvent) => void;
  /** Cancels a pending single-click; call from checkbox and edge-resize presses. */
  suppressPendingClick: () => void;
  /**
   * Marks a drag in progress; the click that ends it on the block is swallowed. The mark clears
   * on pointer release, not on that click: a gesture released off the block sends no click,
   * and the mark would eat the user's next real one.
   */
  markDragging: () => void;
}

/**
 * Popover and click-gesture logic shared by timed PageBlock and all-day AllDayBar. Pointerdown
 * handlers stay per block: body-drag waits for the threshold, edge-resize fires at once.
 */
export function useCalendarBlockPopover(
  opts: UseCalendarBlockPopoverOptions
): UseCalendarBlockPopoverResult {
  const { rightPanel } = useUI();
  const [popoverOpen, setOpen] = useState(opts.autoOpenPopover ?? false);
  const [autoOpenHandled, setAutoOpenHandled] = useState(opts.autoOpenPopover ?? false);
  // The block may mount before the parent's autoOpenPageId commits, so latch the rising edge
  // via the render-time derived-state pattern.
  if (opts.autoOpenPopover && !autoOpenHandled) {
    setAutoOpenHandled(true);
    setOpen(true);
  }
  // The calendar is hidden, not unmounted, when the editor takes over the right panel; its
  // trigger collapses to 0×0 and a portaled popover would float at (0, 0).
  if (popoverOpen && rightPanel !== "calendar") {
    setOpen(false);
  }

  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    return () => {
      if (clickTimerRef.current !== null) clearTimeout(clickTimerRef.current);
    };
  }, []);

  function setPopoverOpen(open: boolean) {
    // A close by Escape or a drag sends the title field no blur, and whoever hears of the close
    // reads the page's title at once.
    const isClosing = popoverOpen && !open;
    if (isClosing) handOverPendingEdits();

    setOpen(open);

    const isConsumed = !open && opts.autoOpenPopover;
    if (isConsumed) opts.onAutoOpenConsumed?.();
  }

  function handlePopoverOpenChange(open: boolean) {
    setPopoverOpen(open);

    const isDismissed = !open && opts.autoOpenPopover;
    if (isDismissed) opts.onAutoOpenDismissed?.();
  }

  function handleClick(e: React.MouseEvent) {
    e.stopPropagation();
    // Radix PopoverTrigger composes onOpenToggle onto onClick; preventDefault
    // suppresses it so the popover opens only from here, not synchronously on
    // the first click of a double-click.
    e.preventDefault();
    if (draggingRef.current) return;

    // WebKit counts clicks against the system's double-click speed, so a double-click the Mac
    // accepts arrives as detail 2 however long after the popover opened it lands.
    const isDoubleClick = e.detail >= 2;
    // A key's click counts 0 and is never the first of a double-click, so it needn't wait.
    const isFromKey = e.detail === 0;
    suppressPendingClick();
    if (isDoubleClick) {
      setPopoverOpen(false);
      opts.onDoubleClick();
      return;
    }
    if (isFromKey) {
      setPopoverOpen(true);
      return;
    }

    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      setPopoverOpen(true);
    }, CLICK_DELAY);
  }

  function suppressPendingClick() {
    if (clickTimerRef.current !== null) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
  }

  function markDragging() {
    draggingRef.current = true;
    const gesture = new AbortController();
    // A timeout, so the click the release dispatches still finds the mark.
    const release = () => {
      // Stryker disable next-line CallExpression: left attached, the listener only clears an already-clear mark
      gesture.abort();
      setTimeout(() => {
        draggingRef.current = false;
      }, 0);
    };
    // Stryker disable next-line ObjectLiteral,BooleanLiteral: nothing stops a pointerup before the window today
    const options = { capture: true, signal: gesture.signal };
    window.addEventListener("pointerup", release, options);
    window.addEventListener("pointercancel", release, options);
  }

  return {
    handleClick,
    handlePopoverOpenChange,
    markDragging,
    popoverOpen,
    setPopoverOpen,
    suppressPendingClick,
  };
}
