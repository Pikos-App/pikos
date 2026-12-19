import type { Folder } from "@pikos/core";
import { writableFolders } from "@pikos/core";
import { FolderOpen, Inbox, Plus } from "lucide-react";
import { useState } from "react";

import { MENU_EMPTY_CLASS, MENU_ITEM_SLOT_CLASS } from "@/shared/components/floatingPanel";
import { FolderSwatch } from "@/shared/components/FolderSwatch";
import type { AnchoredOpen } from "@/shared/components/PickerTrigger";
import { rowValueClass, usePopoverRow } from "@/shared/components/popoverRow";
import { propertyChipClass, useIsPropertyChip } from "@/shared/components/propertyChip";
import { RowValueChevron } from "@/shared/components/RowValueChevron";
import { SearchablePopover, SearchablePopoverItem } from "@/shared/components/SearchablePopover";
import { usePages } from "@/shared/context/PagesContext";

/** A folder menu's row: the Inbox's icon or a folder's dot in one slot, so every name starts at
 *  one edge. `folder` is null for the Inbox. */
export function FolderMenuItem({
  folder,
  onClick,
  selected,
}: {
  folder: Folder | null;
  onClick: () => void;
  selected: boolean;
}) {
  return (
    <SearchablePopoverItem onClick={onClick} selected={selected}>
      <span className={MENU_ITEM_SLOT_CLASS}>
        {folder ? (
          <FolderSwatch color={folder.color} testId="folder-color" />
        ) : (
          <Inbox aria-hidden />
        )}
      </span>
      <span className="min-w-0 flex-1 truncate">{folder?.name ?? "Inbox"}</span>
    </SearchablePopoverItem>
  );
}

export interface FolderChipProps {
  folders: Folder[];
  /** The pages' folder, null for the Inbox, or undefined for pages in more than one. */
  value: string | null | undefined;
  onChange: (folderId: string | null) => void;
  onClose?: () => void;
  anchored?: AnchoredOpen;
}

export function FolderChip({ anchored, folders, onChange, onClose, value }: FolderChipProps) {
  const { createFolder } = usePages();
  const [open, setOpen] = useState(false);
  const activeFolder = folders.find((folder) => folder.id === value) ?? null;
  const label = activeFolder?.name ?? "Inbox";
  const selectableFolders = writableFolders(folders);
  const asChip = useIsPropertyChip();
  const row = usePopoverRow();
  const showSwatch = asChip && !!activeFolder;

  function close() {
    setOpen(false);
    anchored?.onClose();
  }

  async function handleCreate(name: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    const folder = await createFolder({ name: trimmed });
    onChange(folder.id);
    close();
  }

  return (
    <SearchablePopover
      {...(anchored && { anchored })}
      label="Folder"
      onEnter={(q) => {
        const exists = selectableFolders.find((f) => f.name.toLowerCase() === q.toLowerCase());
        if (exists) {
          onChange(exists.id);
          close();
          return;
        }
        void handleCreate(q);
      }}
      onOpenChange={setOpen}
      {...(onClose && { onCloseAutoFocus: onClose })}
      open={open}
      placeholder="Search or add a folder…"
      trigger={
        row ? (
          <button aria-label={`Folder: ${label}`} className={rowValueClass(true)}>
            {activeFolder ? (
              <FolderSwatch color={activeFolder.color} />
            ) : (
              <Inbox aria-hidden="true" className="shrink-0" size={13} />
            )}
            <span className="truncate">{label}</span>
            <RowValueChevron />
          </button>
        ) : (
          <button
            aria-label={`Folder: ${label}`}
            className={
              asChip
                ? propertyChipClass(true)
                : "inline-flex min-w-0 items-center gap-ui-xs rounded text-sm text-subtle focus-ring transition-colors hover:text-muted-foreground"
            }
          >
            {showSwatch ? (
              <FolderSwatch color={activeFolder?.color} testId="folder-chip-swatch" />
            ) : asChip && value === null ? (
              <Inbox aria-hidden="true" className="shrink-0" size={13} />
            ) : (
              <FolderOpen aria-hidden="true" className="shrink-0" size={13} />
            )}
            <span className="max-w-[calc(100px*var(--ui-text-scale,1))] truncate">{label}</span>
          </button>
        )
      }
    >
      {({ close, query }) => {
        const normalizedQuery = query.trim().toLowerCase();
        const filteredFolders = normalizedQuery
          ? selectableFolders
              .filter((f) => f.name.toLowerCase().includes(normalizedQuery))
              .map((f) => {
                const lower = f.name.toLowerCase();
                const rank =
                  lower === normalizedQuery ? 0 : lower.startsWith(normalizedQuery) ? 1 : 2;
                return { folder: f, rank };
              })
              .sort((a, b) => a.rank - b.rank || a.folder.name.localeCompare(b.folder.name))
              .map((x) => x.folder)
          : selectableFolders;
        const canCreate =
          normalizedQuery.length > 0 &&
          !selectableFolders.some((f) => f.name.toLowerCase() === normalizedQuery);

        return (
          <>
            {!normalizedQuery && (
              <FolderMenuItem
                folder={null}
                onClick={() => {
                  onChange(null);
                  close();
                }}
                selected={value === null}
              />
            )}

            {filteredFolders.map((folder) => (
              <FolderMenuItem
                folder={folder}
                key={folder.id}
                onClick={() => {
                  onChange(folder.id);
                  close();
                }}
                selected={value === folder.id}
              />
            ))}

            {canCreate && (
              <SearchablePopoverItem
                className="text-muted-foreground"
                onClick={() => void handleCreate(query)}
              >
                <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                  {query.trim()}
                </span>
                <Plus className="size-[14px] text-muted-foreground" />
              </SearchablePopoverItem>
            )}

            {filteredFolders.length === 0 && !canCreate && (
              <p className={MENU_EMPTY_CLASS}>No folders found</p>
            )}
          </>
        );
      }}
    </SearchablePopover>
  );
}
