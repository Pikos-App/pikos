import type { Folder } from "@pikos/core";
import { CalendarSync, ExternalLink } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { FolderSwatch } from "@/shared/components/FolderSwatch";

/** A block popover's parts: its title, its cards, then its footer, 6pt apart as its cards are
 *  from its edge. */
export function BlockPopoverLayout({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-[calc(6px*var(--ui-text-scale,1))]">{children}</div>;
}

/** The title's line, set in from the cards to where their labels start. */
export const BLOCK_POPOVER_TITLE_CLASS =
  // eslint-disable-next-line pikos/no-bare-outline-none -- a title named in place takes no field and no ring, as field.ts says; its caret marks the focus
  "w-full border-0 bg-transparent px-[calc(8px*var(--ui-text-scale,1))] pt-[calc(6px*var(--ui-text-scale,1))] pb-[calc(2px*var(--ui-text-scale,1))] text-lg leading-[calc(20px*var(--ui-text-scale,1))] font-semibold text-foreground outline-none placeholder:text-text-tertiary";

/** A row's value that can't be changed here, as a synced page's schedule: its text, no chevron. */
export const BLOCK_ROW_TEXT_CLASS = "cursor-default truncate text-base text-text-secondary";

/** A Folder row that can't be changed here, marked as the page's chip marks it: a calendar's
 *  glyph for a connected calendar, the folder's swatch otherwise. */
export function BlockFolderText({ folder, name }: { folder: Folder | undefined; name: string }) {
  return (
    <span
      className={cn(
        BLOCK_ROW_TEXT_CLASS,
        "inline-flex min-w-0 items-center gap-[calc(6px*var(--ui-text-scale,1))]"
      )}
    >
      {folder?.isExternalCalendar ? (
        <CalendarSync aria-hidden="true" className="shrink-0" size={13} />
      ) : (
        <FolderSwatch color={folder?.color} />
      )}
      <span className="truncate">{name}</span>
    </span>
  );
}

/** The footer: Open page as a bordered button, since it sits on the popover's ground rather than
 *  on a card, then the block's icon actions. */
export function BlockPopoverFooter({
  children,
  onOpenPage,
}: {
  children: ReactNode;
  onOpenPage: (e: React.MouseEvent) => void;
}) {
  return (
    <div className="flex items-center gap-[2px] px-[2px] pt-[calc(2px*var(--ui-text-scale,1))]">
      <Button onClick={onOpenPage}>
        <ExternalLink aria-hidden className="size-[12px] text-text-secondary" />
        Open page
      </Button>
      <span className="flex-1" />
      {children}
    </div>
  );
}

/** A footer action's glyph: 14pt in the title bar's icon box. */
export const BLOCK_ACTION_ICON_SIZE = 14;

/** Delete's icon box turns red on hover, as a destructive item does. */
export const BLOCK_DELETE_CLASS = "hover:text-destructive";
