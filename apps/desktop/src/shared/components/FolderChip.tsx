import type { Folder } from "@pikos/core";
import { writableFolders } from "@pikos/core";
import { Check, FolderOpen, Plus } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";
import type { AnchoredOpen } from "@/shared/components/PickerTrigger";
import { propertyChipClass, useIsPropertyChip } from "@/shared/components/propertyChip";
import { SearchablePopover, SearchablePopoverItem } from "@/shared/components/SearchablePopover";
import { usePages } from "@/shared/context/PagesContext";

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
  const showSwatch = asChip && !!activeFolder?.color;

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
      placeholder="Search or create…"
      trigger={
        <button
          aria-label={`Folder: ${label}`}
          className={
            asChip
              ? propertyChipClass(true)
              : "inline-flex min-w-0 items-center gap-ui-xs rounded text-sm text-subtle transition-colors hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          }
        >
          {showSwatch ? (
            <span
              aria-hidden="true"
              className="color-dot h-2.5 w-2.5 shrink-0 rounded-[3px]"
              data-testid="folder-chip-swatch"
              style={{ backgroundColor: activeFolder?.color ?? undefined }}
            />
          ) : (
            <FolderOpen aria-hidden="true" className="shrink-0" size={13} />
          )}
          <span className="max-w-[calc(100px*var(--ui-text-scale,1))] truncate">{label}</span>
        </button>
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
              <SearchablePopoverItem
                className={cn(
                  "justify-between",
                  value === null ? "font-medium text-foreground" : "text-muted-foreground"
                )}
                onClick={() => {
                  onChange(null);
                  close();
                }}
              >
                <span>Inbox</span>
                {value === null && (
                  <Check className="shrink-0 text-foreground" size={12} strokeWidth={2.5} />
                )}
              </SearchablePopoverItem>
            )}

            {filteredFolders.map((folder) => {
              const isSelected = value === folder.id;
              return (
                <SearchablePopoverItem
                  className={cn(
                    "justify-between",
                    isSelected ? "font-medium text-foreground" : "text-muted-foreground"
                  )}
                  key={folder.id}
                  onClick={() => {
                    onChange(folder.id);
                    close();
                  }}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      className="color-dot h-2 w-2 shrink-0 rounded-full"
                      data-testid="folder-color"
                      style={{
                        backgroundColor: folder.color ?? "hsl(var(--muted-foreground) / 0.4)",
                      }}
                    />
                    <span className="truncate">{folder.name}</span>
                  </span>
                  {isSelected && (
                    <Check className="shrink-0 text-foreground" size={12} strokeWidth={2.5} />
                  )}
                </SearchablePopoverItem>
              );
            })}

            {canCreate && (
              <SearchablePopoverItem
                className="justify-between text-muted-foreground"
                onClick={() => void handleCreate(query)}
              >
                <span className="truncate font-medium text-foreground">{query.trim()}</span>
                <Plus className="shrink-0 text-muted-foreground" size={12} strokeWidth={2.5} />
              </SearchablePopoverItem>
            )}

            {filteredFolders.length === 0 && !canCreate && (
              <p className="px-3 py-2 text-xs text-subtle">No folders found</p>
            )}
          </>
        );
      }}
    </SearchablePopover>
  );
}
