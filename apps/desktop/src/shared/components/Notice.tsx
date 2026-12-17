import { CircleCheck, Info, type LucideIcon, TriangleAlert, X } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Every state a notice reports draws one way: a soft tint of its status colour, an icon in that
 *  colour and the text in ordinary ink, with no border. */
const TONES: Record<NoticeTone, { className: string; icon: LucideIcon; iconClassName: string }> = {
  done: {
    className: "bg-[color-mix(in_srgb,var(--status-done)_10%,transparent)]",
    icon: CircleCheck,
    iconClassName: "text-status-done",
  },
  error: {
    className: "bg-[color-mix(in_srgb,var(--status-overdue)_9%,transparent)]",
    icon: TriangleAlert,
    iconClassName: "text-status-overdue",
  },
  info: {
    className: "bg-[color-mix(in_srgb,var(--interactive-primary)_9%,transparent)]",
    icon: Info,
    iconClassName: "text-interactive-primary",
  },
  warning: {
    className: "bg-[color-mix(in_srgb,var(--status-due-soon)_11%,transparent)]",
    icon: TriangleAlert,
    iconClassName: "text-status-due-soon",
  },
};

type NoticeTone = "done" | "error" | "info" | "warning";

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
  const { className, icon: toneIcon, iconClassName } = TONES[tone];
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
