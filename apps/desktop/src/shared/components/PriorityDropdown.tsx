import type { PagePriority } from "@pikos/core";
import { PRIORITY_COLORS } from "@pikos/core";
import { Flag } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

import { MenuItemCheck } from "./MenuItemCheck";
import { rowValueClass, usePopoverRow } from "./popoverRow";
import { propertyChipClass, useIsPropertyChip } from "./propertyChip";
import { RowValueChevron } from "./RowValueChevron";

interface PriorityConfig {
  label: string;
  icon: string;
}

export const PRIORITY_CONFIG: Record<PagePriority, PriorityConfig> = {
  0: { icon: "", label: "No priority" },
  1: { icon: "!!", label: "Urgent" },
  2: { icon: "!", label: "High" },
  3: { icon: "••", label: "Medium" },
  4: { icon: "•", label: "Low" },
};

export const ALL_PRIORITIES: PagePriority[] = [0, 1, 2, 3, 4];

export interface PriorityDropdownProps {
  priority: PagePriority;
  onSelect: (priority: PagePriority) => void;
  variant?: "byline" | "badge";
  onClose?: () => void;
}

export function PriorityDropdown({
  onClose,
  onSelect,
  priority,
  variant = "byline",
}: PriorityDropdownProps) {
  const cfg = PRIORITY_CONFIG[priority];
  const colour = PRIORITY_COLORS[priority];
  const hasPriority = priority !== 0;
  const asChip = useIsPropertyChip();
  const row = usePopoverRow();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {row ? (
          <button aria-label={`Priority: ${cfg.label}`} className={rowValueClass(hasPriority)}>
            <span className={cn("truncate", hasPriority && colour)}>{cfg.label}</span>
            <RowValueChevron />
          </button>
        ) : asChip ? (
          <button aria-label={`Priority: ${cfg.label}`} className={propertyChipClass(hasPriority)}>
            <Flag aria-hidden="true" className={cn("shrink-0", hasPriority && colour)} size={13} />
            {hasPriority && <span className={colour}>{cfg.label}</span>}
          </button>
        ) : variant === "badge" ? (
          <button
            aria-label={`Priority: ${cfg.label}`}
            className={cn(
              "flex shrink-0 items-center justify-center rounded px-[3px] text-sm leading-none font-semibold focus-ring transition-opacity hover:opacity-80",
              colour
            )}
            onClick={(e) => e.stopPropagation()}
          >
            {hasPriority ? cfg.icon : "—"}
          </button>
        ) : (
          // Label only: beside the byline's separator dots a glyph read as a stray mark, and
          // an unset priority's dash read as a value.
          <button
            aria-label={`Priority: ${cfg.label}`}
            className={cn(
              "inline-flex shrink-0 items-center rounded text-sm whitespace-nowrap focus-ring transition-opacity hover:opacity-80",
              colour
            )}
          >
            {cfg.label}
          </button>
        )}
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        className="min-w-[calc(180px*var(--ui-text-scale,1))]"
        {...(onClose && {
          onCloseAutoFocus: (e: Event) => {
            e.preventDefault();
            onClose();
          },
        })}
      >
        {ALL_PRIORITIES.map((p) => {
          const c = PRIORITY_CONFIG[p];
          const isSelected = priority === p;
          return (
            <DropdownMenuItem
              aria-checked={isSelected}
              key={p}
              onSelect={() => onSelect(p)}
              role="menuitemradio"
            >
              <MenuItemCheck checked={isSelected} />
              <span
                aria-hidden
                className={cn(
                  "w-[calc(18px*var(--ui-text-scale,1))] shrink-0 text-center text-sm font-semibold",
                  PRIORITY_COLORS[p]
                )}
              >
                {c.icon}
              </span>
              <span>{c.label}</span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
