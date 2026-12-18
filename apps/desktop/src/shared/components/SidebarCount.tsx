import { cn } from "@/lib/utils";

import { RollingCount } from "./RollingCount";
import { sidebarCountLabel } from "./sidebarRow";

/** A sidebar entry's page count. */
export function SidebarCount({ value }: { value: number }) {
  return (
    <RollingCount
      className="shrink-0 justify-items-end text-sm font-normal text-subtle"
      label={sidebarCountLabel(value)}
      value={value}
    />
  );
}

/**
 * A folder or calendar's count: shown only while its row is selected, under the pointer or focused
 * from the keyboard, since a count there prompts nothing. It keeps its width while hidden, so the
 * name never shifts when it appears. The row needs the `group/row` class, and says the count in its
 * own name (`sidebarRowName`), so a screen reader hears it whether or not it shows.
 */
export function SidebarRowCount({ isActive, value }: { isActive: boolean; value: number }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "shrink-0 transition-opacity duration-[var(--transition-fast)]",
        isActive
          ? "opacity-100"
          : "opacity-0 group-hover/row:opacity-100 group-focus-visible/row:opacity-100"
      )}
    >
      <SidebarCount value={value} />
    </span>
  );
}
