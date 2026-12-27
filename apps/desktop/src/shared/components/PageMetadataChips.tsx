import type { PageStatus } from "@pikos/core";
// One renderer for every metadata chip row. Each call site keeps its own container element and
// picks the chips, their order and their grouping; this module owns the scaffolding (byline
// separators or labelled rows) and the shared prop wiring.
import { Fragment, type ReactNode, useRef } from "react";

import { cn } from "@/lib/utils";

import { BylineSeparator } from "./BylineSeparator";
import { DateTimePicker, type DateTimePickerProps } from "./DateTimePicker";
import { FolderChip, type FolderChipProps } from "./FolderChip";
import { PopoverRowContext, rowValueClass } from "./popoverRow";
import { PriorityDropdown, type PriorityDropdownProps } from "./PriorityDropdown";
import { propertyChipClass, PropertyChipContext } from "./propertyChip";
import { RecurrencePopover, type RecurrencePopoverProps } from "./RecurrencePopover";
import { ReminderDropdown, type ReminderDropdownProps } from "./ReminderDropdown";
import { SettingsCard, SettingsRow } from "./SettingsGroup";
import { TagsPopover, type TagsPopoverProps } from "./TagsPopover";
import { TaskCheckbox } from "./TaskCheckbox";

/** `chips` is the page's properties row: each picker draws as a chip, with no separators. */
export type MetadataChipLayout = "byline" | "chips" | "rows";

export interface StatusChipProps {
  status: PageStatus;
  onToggle: () => void;
  /** Option-click on an open page. */
  onSkip: () => void;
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
  /** In `rows`, the card the row sits in, as Settings groups its rows: a row naming a different
   *  card from the one before it starts a new card. */
  card?: string;
}

interface PageMetadataChipsProps {
  layout: MetadataChipLayout;
  /** Rendered in order. Falsy entries drop out with their separator or labelled row. */
  groups: (MetadataChipGroup | false | null | undefined)[];
}

const STATUS_WORDS: Record<PageStatus, string> = {
  done: "Done",
  not_started: "Open",
  skipped: "Skipped",
};

function StatusChip({
  layout,
  onSkip,
  onToggle,
  status,
}: StatusChipProps & { layout: MetadataChipLayout }) {
  const isOpenPage = status === "not_started";
  return (
    <button
      aria-label={isOpenPage ? "Complete" : "Reopen"}
      className={
        layout === "chips"
          ? cn("group/status", propertyChipClass(true))
          : layout === "byline"
            ? "group/status inline-flex items-center gap-ui-sm rounded focus-ring transition-colors hover:text-muted-foreground"
            : cn("group/status gap-ui-sm", rowValueClass(true))
      }
      onClick={(e) => (e.altKey && isOpenPage ? onSkip() : onToggle())}
      title={isOpenPage ? "Option-click to skip" : undefined}
    >
      <TaskCheckbox
        as="span"
        className={isOpenPage ? "group-hover/status:border-foreground/60" : undefined}
        onChange={onToggle}
        onSkip={onSkip}
        status={status}
      />
      {/* The other word sits unseen in the same grid cell, so the chip is as wide as the wider
          one and ticking moves nothing beside it. */}
      <span
        className="inline-grid text-left after:invisible after:col-start-1 after:row-start-1 after:content-[attr(data-other)]"
        data-other={isOpenPage ? "Done" : "Open"}
      >
        <span className="col-start-1 row-start-1">{STATUS_WORDS[status]}</span>
      </span>
    </button>
  );
}

/** A labelled row of a popover's card, which its pickers draw their values in and anchor to. */
function MetadataRow({ children, label }: { children: ReactNode; label: string }) {
  const rowRef = useRef<HTMLDivElement>(null);

  return (
    <PopoverRowContext.Provider value={rowRef}>
      <SettingsRow dense label={label} ref={rowRef}>
        {children}
      </SettingsRow>
    </PopoverRowContext.Provider>
  );
}

function chipKey(chip: MetadataChip): string {
  return chip.kind === "node" ? chip.id : chip.kind;
}

function renderChip(chip: MetadataChip, layout: MetadataChipLayout): ReactNode {
  switch (chip.kind) {
    case "date":
      return <DateTimePicker {...chip.props} />;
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
    const cards: (typeof visible)[] = [];
    for (const group of visible) {
      const current = cards[cards.length - 1];
      const continuesCard = current !== undefined && current[0]?.card === group.card;
      if (continuesCard) current.push(group);
      else cards.push([group]);
    }

    return (
      <>
        {cards.map((rows) => (
          <SettingsCard dense key={rows[0]?.key}>
            {rows.map((group) => (
              <MetadataRow key={group.key} label={group.key}>
                {renderChips(group)}
              </MetadataRow>
            ))}
          </SettingsCard>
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
