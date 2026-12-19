import type { Folder } from "@pikos/core";
import { currentPaletteColor, PALETTE_COLORS } from "@pikos/core";
import { Palette } from "lucide-react";

import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { FolderSwatch } from "@/shared/components/FolderSwatch";
import { MenuItemCheck } from "@/shared/components/MenuItemCheck";

interface FolderColorSubmenuProps {
  current: Folder["color"];
  onColorChange: (color: string) => void;
}

export function FolderColorSubmenu({ current, onColorChange }: FolderColorSubmenuProps) {
  const currentColor = currentPaletteColor(current)?.toUpperCase();

  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <Palette aria-hidden />
        Color
      </ContextMenuSubTrigger>
      <ContextMenuSubContent>
        {PALETTE_COLORS.map(({ label, value }) => {
          const isCurrent = currentColor === value.toUpperCase();

          return (
            <ContextMenuItem
              aria-checked={isCurrent}
              key={value}
              onSelect={() => onColorChange(value)}
              role="menuitemradio"
            >
              <MenuItemCheck checked={isCurrent} />
              <FolderSwatch color={value} />
              {label}
            </ContextMenuItem>
          );
        })}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}
