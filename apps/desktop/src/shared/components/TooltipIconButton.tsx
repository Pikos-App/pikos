import type { ButtonHTMLAttributes, ReactNode } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { KeyboardShortcut } from "./KeyboardShortcut";

/** The title bar's icon button: the 24pt box, for a 16pt glyph. */
export const ICON_BUTTON_CLASS =
  "focus-ring ui-control flex shrink-0 items-center justify-center rounded-md text-text-tertiary transition-[background-color,color] duration-[var(--transition-fast)] hover:bg-surface-content-hover hover:text-text-secondary";

interface TooltipIconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  shortcut?: string;
  icon: ReactNode;
  side?: "top" | "right" | "bottom" | "left";
}

export function TooltipIconButton({
  className,
  icon,
  label,
  shortcut,
  side = "bottom",
  ...props
}: TooltipIconButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={label}
          className={cn(ICON_BUTTON_CLASS, className)}
          type="button"
          {...props}
        >
          {icon}
        </button>
      </TooltipTrigger>
      <TooltipContent side={side}>
        <span className={cn("inline-flex items-center", shortcut && "gap-1.5")}>
          {label}
          {shortcut && <KeyboardShortcut shortcut={shortcut} />}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}
