import type { ComponentProps } from "react";

import { PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { FLOATING_GROUPED_CLASS } from "@/shared/components/floatingPanel";
import { useUI } from "@/shared/context/UIContext";
import { POPOVER_COLLISION_PADDING, useBesideSide } from "@/shared/hooks/useBesideSide";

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
 *
 * Asked for `side="right"`, it opens left of the block when the right has no room and below it
 * when neither side has, and it never leaves the window.
 */
export function BlockPopoverContent({
  className,
  ...props
}: Omit<ComponentProps<typeof PopoverContent>, "ref">) {
  const { rightPanel } = useUI();
  const prefersBeside = props.side === "right";
  const [besideSide, contentRef] = useBesideSide(
    (content) =>
      prefersBeside ? document.querySelector(`[aria-controls="${CSS.escape(content.id)}"]`) : null,
    props.sideOffset ?? 0
  );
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

  return (
    <PopoverContent
      {...props}
      className={cn(
        FLOATING_GROUPED_CLASS,
        "flex max-h-(--radix-popover-content-available-height) w-[calc(304px*var(--ui-text-scale,1))] flex-col overflow-y-auto",
        className
      )}
      collisionPadding={POPOVER_COLLISION_PADDING}
      onOpenAutoFocus={handleOpenAutoFocus}
      ref={contentRef}
      side={prefersBeside ? besideSide : (props.side ?? "bottom")}
      sticky="always"
    />
  );
}
