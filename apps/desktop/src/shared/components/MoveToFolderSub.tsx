import type { Folder } from "@pikos/core";
import { writableFolders } from "@pikos/core";
import { FolderOpen, Inbox } from "lucide-react";

import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { MENU_ITEM_SLOT_CLASS } from "@/shared/components/floatingPanel";
import { FolderSwatch } from "@/shared/components/FolderSwatch";

import { MenuItemCheck } from "./MenuItemCheck";

/** A page menu's Move to folder submenu: the Inbox, then every folder a page can be filed in. */
export function MoveToFolderSub({
  currentFolderId,
  folders,
  onMoveToFolder,
}: {
  currentFolderId: string | null;
  folders: Folder[];
  onMoveToFolder: (folderId: string | null) => void;
}) {
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>
        <FolderOpen aria-hidden />
        Move to folder
      </ContextMenuSubTrigger>
      <ContextMenuSubContent>
        <ContextMenuItem
          aria-checked={currentFolderId === null}
          onSelect={() => onMoveToFolder(null)}
          role="menuitemradio"
        >
          <MenuItemCheck checked={currentFolderId === null} />
          <Inbox aria-hidden />
          Inbox
        </ContextMenuItem>
        {writableFolders(folders).map((folder) => (
          <ContextMenuItem
            aria-checked={currentFolderId === folder.id}
            key={folder.id}
            onSelect={() => onMoveToFolder(folder.id)}
            role="menuitemradio"
          >
            <MenuItemCheck checked={currentFolderId === folder.id} />
            <span className={MENU_ITEM_SLOT_CLASS}>
              <FolderSwatch color={folder.color} />
            </span>
            {folder.name}
          </ContextMenuItem>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}
