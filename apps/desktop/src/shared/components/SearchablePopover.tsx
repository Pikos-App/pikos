import { Check } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Popover, PopoverContent } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { scrollByWheel } from "@/shared/utils/scrollByWheel";

import { MENU_ITEM_CLASS, MENU_SEPARATOR_CLASS } from "./floatingPanel";
import { type AnchoredOpen, PickerTrigger } from "./PickerTrigger";

interface SearchablePopoverProps {
  /** The popover's accessible name; a dialog without one is announced as just "dialog". */
  label: string;
  trigger: ReactNode;
  placeholder?: string;
  align?: "start" | "center" | "end";
  className?: string;
  onQueryChange?: (query: string) => void;
  /** Called on Enter keypress in the search input. Receives the trimmed query. */
  onEnter?: (query: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  anchored?: AnchoredOpen;
  /** Cancels Radix's focus-restore on close and calls this instead. */
  onCloseAutoFocus?: () => void;
  children: (opts: { query: string; close: () => void; clearQuery: () => void }) => ReactNode;
}

export function SearchablePopover({
  align = "start",
  anchored,
  children,
  className = "w-52",
  label,
  onCloseAutoFocus,
  onEnter,
  onOpenChange,
  onQueryChange,
  open: controlledOpen,
  placeholder = "Search…",
  trigger,
}: SearchablePopoverProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [query, setQuery] = useState("");

  const open = anchored !== undefined || (controlledOpen ?? internalOpen);

  function handleOpenChange(next: boolean) {
    if (!next) setQuery("");
    setInternalOpen(next);
    onOpenChange?.(next);
    if (!next) anchored?.onClose();
  }

  function close() {
    handleOpenChange(false);
  }

  function handleQueryChange(value: string) {
    setQuery(value);
    onQueryChange?.(value);
  }

  return (
    <Popover onOpenChange={handleOpenChange} open={open}>
      <PickerTrigger anchored={anchored}>{trigger}</PickerTrigger>

      <PopoverContent
        align={align}
        aria-label={label}
        className={`${className} p-[4px]`}
        {...(onCloseAutoFocus && {
          onCloseAutoFocus: (e: Event) => {
            e.preventDefault();
            onCloseAutoFocus();
          },
        })}
      >
        <div className="flex min-h-[calc(26px*var(--ui-text-scale,1))] items-center">
          <input
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            autoFocus
            className="w-full bg-transparent px-2 py-1 text-xs text-foreground outline-none placeholder:text-subtle"
            onChange={(e) => handleQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              if (e.key === "Enter" && query.trim()) {
                onEnter?.(query.trim());
                setQuery("");
              }
            }}
            placeholder={placeholder}
            value={query}
          />
        </div>

        <div className={MENU_SEPARATOR_CLASS} role="separator" />

        <div className="max-h-48 overflow-y-auto" ref={scrollByWheel}>
          {children({ clearQuery: () => setQuery(""), close, query })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function SearchablePopoverItem({
  children,
  className,
  onClick,
  selected,
}: {
  children: ReactNode;
  className?: string;
  onClick: () => void;
  /** Marks the current value with a check, the one selected style every Pikos menu shares.
   *  `data-selected` is also what a list scrolls to when it opens. */
  selected?: boolean;
}) {
  return (
    <button
      className={cn(MENU_ITEM_CLASS, "hover:bg-accent", className)}
      data-selected={selected}
      onClick={onClick}
    >
      {children}
      {selected && <Check aria-hidden className="ml-auto size-[14px] text-muted-foreground" />}
    </button>
  );
}
