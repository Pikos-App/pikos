import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

interface EmptyStateProps {
  icon?: LucideIcon;
  message: string;
  children?: React.ReactNode;
  compact?: boolean;
  /** Marks the icon as the one a tick that empties the list turns in (shared/motion/listMotion.ts). */
  iconTurnsIn?: boolean;
}

export function EmptyState({
  children,
  compact = false,
  icon: Icon,
  iconTurnsIn = false,
  message,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center px-4",
        compact ? "gap-2 py-6" : "gap-3 py-12"
      )}
    >
      {Icon && (
        <Icon
          className="text-text-tertiary"
          data-turns-in={iconTurnsIn ? "" : undefined}
          size={24}
          strokeWidth={1}
        />
      )}
      <div className="text-center">
        <p className="type-body-sm text-text-tertiary">{message}</p>
        {children}
      </div>
    </div>
  );
}
