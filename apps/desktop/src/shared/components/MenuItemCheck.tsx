import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

import { MENU_ITEM_SLOT_CLASS } from "./floatingPanel";

/**
 * How every picker and menu marks its current value: a 16pt check in a slot each item reserves at
 * its trailing edge, so every label starts at the item's own leading edge with nothing ahead of
 * it. `order-last` puts it there wherever an item places it. The item's text stays regular weight.
 */
export function MenuItemCheck({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(MENU_ITEM_SLOT_CLASS, "order-last ml-auto")}
      data-menu-check={checked || undefined}
    >
      {checked && <Check className="size-[16px] text-foreground" />}
    </span>
  );
}
