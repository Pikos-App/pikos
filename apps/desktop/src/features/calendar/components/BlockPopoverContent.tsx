import type { ComponentProps } from "react";

import { PopoverContent } from "@/components/ui/popover";
import { useUI } from "@/shared/context/UIContext";

/**
 * A calendar block's popover, unmounted outright while the calendar is hidden.
 *
 * The calendar hides under an Activity when a page opens, which disconnects its effects. A
 * popover closing then waits on a fade whose end its effect no longer hears, and stays on
 * screen at the window's top left where its hidden block collapsed. It isn't unmounted on every
 * close: the title is saved as the popover closes, and an unmount would cut that off.
 *
 * A popover with no title to type into opens focused on itself rather than its first chip, so a
 * click doesn't open it with a focus ring on a row nobody chose; Tab still reaches every chip.
 */
export function BlockPopoverContent(props: ComponentProps<typeof PopoverContent>) {
  const { rightPanel } = useUI();
  const isCalendarHidden = rightPanel !== "calendar";
  if (isCalendarHidden) return null;

  function handleOpenAutoFocus(e: Event) {
    props.onOpenAutoFocus?.(e);
    const content = e.currentTarget;
    if (e.defaultPrevented || !(content instanceof HTMLElement)) return;

    const hasTitleField = !!content.querySelector("input");
    if (hasTitleField) return;

    e.preventDefault();
    content.focus();
  }

  return <PopoverContent {...props} onOpenAutoFocus={handleOpenAutoFocus} />;
}
