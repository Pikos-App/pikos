import type { Folder, TagCount } from "@pikos/core";
import { writableFolders } from "@pikos/core";

/** A tap that writes one search operator into the field, the phone's search chips on the Mac. */
export interface NarrowingChip {
  label: string;
  operator: string;
  /** A folder's colour; undefined on a state or a tag. */
  color?: string | null;
}

const STATE_CHIPS: NarrowingChip[] = [
  { label: "Open", operator: "is:open" },
  { label: "Completed", operator: "is:done" },
  { label: "Scheduled", operator: "is:scheduled" },
  { label: "Due today", operator: "due:today" },
  { label: "Due this week", operator: "due:week" },
  { label: "Urgent", operator: "priority:urgent" },
  { label: "High priority", operator: "priority:high" },
];

/** As many as the phone offers, so a workspace with hundreds of tags keeps the row short. */
const TAG_CHIP_LIMIT = 12;

function folderOperator(name: string): string {
  const needsQuotes = /\s/.test(name);

  return needsQuotes ? `folder:"${name}"` : `folder:${name}`;
}

export function narrowingChips(folders: Folder[], tags: TagCount[]): NarrowingChip[] {
  const folderChips = writableFolders(folders).map((folder) => ({
    color: folder.color ?? null,
    label: folder.name,
    operator: folderOperator(folder.name),
  }));
  const tagChips = tags.slice(0, TAG_CHIP_LIMIT).map((tag) => ({
    label: `#${tag.name}`,
    operator: `tag:${tag.name}`,
  }));

  return [...STATE_CHIPS, ...folderChips, ...tagChips];
}
