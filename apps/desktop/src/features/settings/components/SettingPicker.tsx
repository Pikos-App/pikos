import { ChevronDown } from "lucide-react";
import { useState } from "react";

import { buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { SearchablePopoverItem } from "@/shared/components/SearchablePopover";

const RAISED_BUTTON_CLASS = buttonVariants({ variant: "raised" });

/**
 * The trigger every settings dropdown uses: the raised button with the current value and a
 * chevron. The chevron is what marks it as a picker rather than an action.
 */
export function PickerTrigger({
  ariaLabel,
  children,
  className,
  ...rest
}: React.ComponentProps<"button"> & {
  /** Must contain the visible value: the row's label is a <p>, not a <label>,
   *  so nothing else associates the two for a screen reader. */
  ariaLabel?: string;
}) {
  return (
    // `rest` is what Radix's asChild hands down — the open handler, aria-expanded
    // and the ref. Dropping it renders a button that does nothing.
    <button
      {...rest}
      {...(ariaLabel !== undefined && { "aria-label": ariaLabel })}
      className={cn(
        RAISED_BUTTON_CLASS,
        "gap-[calc(5px*var(--ui-text-scale,1))] pr-[calc(6px*var(--ui-text-scale,1))] pl-[calc(8px*var(--ui-text-scale,1))] font-normal",
        className
      )}
    >
      {children}
      <ChevronDown className="size-3.5 text-text-tertiary" />
    </button>
  );
}

/** Scrolls the current value into view when the list opens. A 48-entry time list
 *  otherwise opens at midnight however far from it the setting is. */
function centreSelected(node: HTMLDivElement | null): void {
  if (!node) return;
  const item = node.querySelector<HTMLElement>('[data-selected="true"]');
  if (!item) return;
  node.scrollTop = item.offsetTop - node.clientHeight / 2 + item.offsetHeight / 2;
}

interface SettingPickerProps<T extends string | number> {
  label: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  /** The open list's least width; it grows to its longest option rather than wrap one. The
   *  trigger is always sized to its own value, so every picker in Settings reads as the same
   *  control whatever it holds. */
  listClassName?: string;
}

export function SettingPicker<T extends string | number>({
  label,
  listClassName = "min-w-28",
  onChange,
  options,
  value,
}: SettingPickerProps<T>) {
  const [open, setOpen] = useState(false);
  const shown = options.find((o) => o.id === value)?.label ?? String(value);

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <PickerTrigger ariaLabel={`${label}: ${shown}`}>
          <span className="label-lift">{shown}</span>
        </PickerTrigger>
      </PopoverTrigger>
      <PopoverContent align="end" className={`w-max ${listClassName} p-[4px]`}>
        <div className="max-h-48 overflow-y-auto" ref={centreSelected}>
          {options.map((opt) => (
            <SearchablePopoverItem
              key={String(opt.id)}
              onClick={() => {
                onChange(opt.id);
                setOpen(false);
              }}
              selected={opt.id === value}
            >
              {opt.label}
            </SearchablePopoverItem>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
