import { cn } from "@/lib/utils";

/** The folder fallback swatch: a folder with no colour still shows one, in tertiary grey. */
export const FOLDER_SWATCH_FALLBACK = "var(--text-tertiary)";

/**
 * How a folder is drawn wherever it's named: a 10pt rounded square, the same in the sidebar,
 * menus, pickers, the folder chip and while dragging. A page row's trailing dot is round
 * instead, because it marks the row rather than naming the folder.
 */
export function FolderSwatch({
  className,
  color,
  testId,
}: {
  className?: string;
  color: string | null | undefined;
  testId?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn("color-dot size-[10px] shrink-0 rounded-sm", className)}
      data-testid={testId}
      style={{ backgroundColor: color || FOLDER_SWATCH_FALLBACK }}
    />
  );
}
