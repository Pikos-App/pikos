// One renderer for every metadata chip row. Each call site keeps its own container element and
// picks the chips, their order and their grouping; this module owns the scaffolding (byline
// separators or labelled rows) and the shared prop wiring.

import { Fragment, type ReactNode } from "react";

import { cn } from "@/lib/utils";

import { BylineSeparator } from "./BylineSeparator";
import { DateTimePicker, type DateTimePickerProps } from "./DateTimePicker";
import { FolderChip, type FolderChipProps } from "./FolderChip";
import { PriorityDropdown, type PriorityDropdownProps } from "./PriorityDropdown";
import { propertyChipClass, PropertyChipContext } from "./propertyChip";
import { RecurrencePopover, type RecurrencePopoverProps } from "./RecurrencePopover";
import { ReminderDropdown, type ReminderDropdownProps } from "./ReminderDropdown";
import { TagsPopover, type TagsPopoverProps } from "./TagsPopover";
import { TaskCheckbox } from "./TaskCheckbox";

/** `chips` is the page's properties row: each picker draws as a chip, with no separators. */
export type MetadataChipLayout = "byline" | "chips" | "rows";

export interface StatusChipProps {
  checked: boolean;
  onToggle: () => void;
}

/**
 * `node` is the escape hatch for per-site pieces that aren't shared chips (a synced page's
 * schedule label, the editor's date popover, the save-failed retry). Its `id` keys the slot, so a
 * chip that comes and goes never shifts its neighbours' identity.
 */
export type MetadataChip =
  | { kind: "date"; props: DateTimePickerProps }
  | { kind: "folder"; props: FolderChipProps }
  | { id: string; kind: "node"; node: ReactNode }
  | { kind: "priority"; props: PriorityDropdownProps }
  | { kind: "recurrence"; props: RecurrencePopoverProps }
  | { kind: "reminder"; props: ReminderDropdownProps }
  | { kind: "status"; props: StatusChipProps }
  | { kind: "tags"; props: TagsPopoverProps };

export interface MetadataChipGroup {
  key: string;
  chips: (MetadataChip | false | null | undefined)[];
  /** Wrap the group's chips in their own flex box rather than as direct children of the container. */
  boxed?: boolean;
}

interface PageMetadataChipsProps {
  layout: MetadataChipLayout;
  /** Rendered in order. Falsy entries drop out with their separator or labelled row. */
  groups: (MetadataChipGroup | false | null | undefined)[];
}

function StatusChip({
  checked,
  layout,
  onToggle,
}: StatusChipProps & { layout: MetadataChipLayout }) {
  const label = checked ? "Done" : "Open";
  return (
    <button
      aria-label={checked ? "Reopen" : "Complete"}
      className={
        layout === "chips"
          ? cn("group/status", propertyChipClass(true))
          : layout === "byline"
            ? "group/status inline-flex items-center gap-ui-sm rounded transition-colors hover:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            : "group/status inline-flex items-center gap-ui-sm rounded text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      }
      onClick={onToggle}
    >
      <TaskCheckbox
        as="span"
        checked={checked}
        className={!checked ? "group-hover/status:border-foreground/60" : undefined}
        onChange={onToggle}
      />
      {/* The other word sits unseen in the same grid cell, so the chip is as wide as the wider
          one and toggling moves nothing beside it. */}
      <span
        className="inline-grid text-left after:invisible after:col-start-1 after:row-start-1 after:content-[attr(data-other)]"
        data-other={checked ? "Open" : "Done"}
      >
        <span className="col-start-1 row-start-1">{label}</span>
      </span>
    </button>
  );
}

function chipKey(chip: MetadataChip): string {
  return chip.kind === "node" ? chip.id : chip.kind;
}

function renderChip(chip: MetadataChip, layout: MetadataChipLayout): ReactNode {
  switch (chip.kind) {
    case "date":
      // In the calendar's labelled rows the picker opens beside them, not over the rows below.
      return <DateTimePicker side={layout === "rows" ? "right" : "bottom"} {...chip.props} />;
    case "folder":
      return <FolderChip {...chip.props} />;
    case "node":
      return chip.node;
    case "priority":
      return <PriorityDropdown {...chip.props} />;
    case "recurrence":
      return <RecurrencePopover {...chip.props} />;
    case "reminder":
      return <ReminderDropdown {...chip.props} />;
    case "status":
      return <StatusChip {...chip.props} layout={layout} />;
    case "tags":
      return <TagsPopover {...chip.props} />;
  }
}

export function PageMetadataChips({ groups, layout }: PageMetadataChipsProps) {
  const visible = groups
    .filter((group) => !!group)
    .map((group) => ({ ...group, chips: group.chips.filter((chip) => !!chip) }));

  function renderChips(group: (typeof visible)[number]): ReactNode {
    const chips = group.chips.map((chip) => (
      <Fragment key={chipKey(chip)}>{renderChip(chip, layout)}</Fragment>
    ));
    if (!group.boxed || layout === "chips") return chips;
    return (
      <div
        className={
          layout === "byline"
            ? "inline-flex shrink-0 items-center gap-ui-md"
            : "flex items-center gap-ui-md"
        }
      >
        {chips}
      </div>
    );
  }

  if (layout === "rows") {
    return (
      <>
        {visible.map((group) => (
          <div className="flex items-center gap-3" key={group.key}>
            {/* The label column scales with the interface. Fixed at `w-14` the label
                outgrew its own box at a large text size and ran into the value beside
                it, so the row read as one word. */}
            <span className="type-ui-sm w-[calc(3.5rem*var(--ui-text-scale,1))] shrink-0 text-subtle">
              {group.key}
            </span>
            {renderChips(group)}
          </div>
        ))}
      </>
    );
  }

  if (layout === "chips") {
    return (
      <PropertyChipContext.Provider value>
        {visible.map((group) => (
          <Fragment key={group.key}>{renderChips(group)}</Fragment>
        ))}
      </PropertyChipContext.Provider>
    );
  }

  return (
    <>
      {visible.map((group, groupIndex) => (
        <Fragment key={group.key}>
          {groupIndex > 0 && <BylineSeparator />}
          {renderChips(group)}
        </Fragment>
      ))}
    </>
  );
}
