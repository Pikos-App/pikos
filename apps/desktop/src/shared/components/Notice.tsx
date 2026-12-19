import { type LucideIcon, X } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { NOTICE_TONES, type NoticeTone } from "./noticeTones";

export function Notice({
  actions,
  children,
  icon,
  onDismiss,
  role = "status",
  title,
  tone,
}: {
  /** Raised buttons, or one filled teal for the action that takes you somewhere. */
  actions?: ReactNode;
  children?: ReactNode;
  icon?: LucideIcon;
  /** Draws a close button at the trailing end. */
  onDismiss?: () => void;
  role?: "alert" | "status";
  title: ReactNode;
  tone: NoticeTone;
}) {
  const { className, icon: toneIcon, iconClassName } = NOTICE_TONES[tone];
  const Icon = icon ?? toneIcon;

  return (
    <div
      className={cn(
        "flex items-start gap-[10px] rounded-lg py-[12px] pr-[10px] pl-[calc(14px*var(--ui-text-scale,1))]",
        className
      )}
      role={role}
    >
      <Icon className={cn("mt-[1.5px] size-[15px] shrink-0", iconClassName)} />
      <div className="min-w-0 flex-1">
        <div className="text-base leading-[calc(18px*var(--ui-text-scale,1))] font-medium text-foreground">
          {title}
        </div>
        {children && (
          <div className="mt-px text-sm leading-[calc(16px*var(--ui-text-scale,1))] text-text-secondary">
            {children}
          </div>
        )}
        {actions && <div className="mt-[10px] flex items-center gap-[8px]">{actions}</div>}
      </div>
      {onDismiss && (
        <Button aria-label="Dismiss" onClick={onDismiss} size="icon" variant="ghost">
          <X />
        </Button>
      )}
    </div>
  );
}
