import type { LucideIcon } from "lucide-react";

interface EmptyStateProps {
  icon?: LucideIcon;
  message: string;
  /** The lines under the message, each its own element; they draw at 12pt in tertiary. */
  children?: React.ReactNode;
  /** Marks the icon as the one a tick that empties the list turns in (shared/motion/listMotion.ts). */
  iconTurnsIn?: boolean;
}

/** What an empty pane shows: a thin 24pt icon, a 13/500 line, and 12pt tertiary lines under it. An
 *  empty menu or panel says so in one line instead (`MENU_EMPTY_CLASS`). */
export function EmptyState({
  children,
  icon: Icon,
  iconTurnsIn = false,
  message,
}: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-4 py-12">
      {Icon && (
        <Icon
          className="text-text-tertiary"
          data-turns-in={iconTurnsIn ? "" : undefined}
          size={24}
          strokeWidth={1}
        />
      )}
      <div className="flex flex-col items-center gap-[calc(4px*var(--ui-text-scale,1))] text-center text-sm text-text-tertiary">
        <p className="type-ui text-text-secondary">{message}</p>
        {children}
      </div>
    </div>
  );
}
