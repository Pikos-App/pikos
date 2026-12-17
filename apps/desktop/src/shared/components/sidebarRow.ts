import type { CSSProperties } from "react";

import type { ListDensity } from "@/shared/context/InterfaceSettingsContext";

/** A sidebar row's height at 100% interface text. Cozy, the default, is the polish's 28pt row;
 *  the other densities keep their step either side of it. */
export const SIDEBAR_ROW_HEIGHT: Record<ListDensity, number> = {
  compact: 24,
  cozy: 28,
  spacious: 36,
};

/** Every sidebar entry wears this box so a selection reads the same wherever it lands. Its padding
 *  and gap ride the interface scale, as the label does. */
export const SIDEBAR_ENTRY_BOX =
  "flex items-center gap-[calc(8px*var(--ui-text-scale,1))] rounded-md px-[calc(8px*var(--ui-text-scale,1))] text-base";

export function sidebarRowStyle(density: ListDensity): CSSProperties {
  return { minHeight: `calc(${SIDEBAR_ROW_HEIGHT[density]}px * var(--ui-text-scale, 1))` };
}

export function sidebarCountLabel(value: number): string {
  return value > 99 ? "99+" : String(value);
}

/** A sidebar row's accessible name with its count, as a smart view's reads from its text. */
export function sidebarRowName(name: string, count: number | undefined): string {
  return count !== undefined && count > 0 ? `${name} ${sidebarCountLabel(count)}` : name;
}
