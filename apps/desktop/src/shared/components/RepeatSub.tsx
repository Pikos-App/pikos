import type { PageSummary } from "@pikos/core";
import { parseLocalISO, parseRrule } from "@pikos/core";
import { Check, Repeat2 } from "lucide-react";

import {
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { useNow } from "@/shared/hooks/useNow";
import { usePageMetadataWrites } from "@/shared/hooks/usePageMetadataWrites";

import {
  computePresets,
  type Preset,
  presetRrule,
  shapesMatch,
} from "./recurrence/recurrenceConstants";

function CheckedItem({
  checked,
  label,
  onSelect,
}: {
  checked: boolean;
  label: string;
  onSelect: () => void;
}) {
  return (
    <ContextMenuItem className="justify-between" onSelect={onSelect}>
      {label}
      {checked && <Check aria-hidden size={12} />}
    </ContextMenuItem>
  );
}

/**
 * A page's repeat as a submenu: the repeat picker's choices, named and ordered as it lists them,
 * the phone's order. Custom… opens that picker for what a preset can't say.
 */
export function RepeatSub({
  onCustom,
  onStopRepeating,
  page,
  rrule,
}: {
  page: PageSummary;
  rrule: string | null;
  onCustom: () => void;
  onStopRepeating: () => void;
}) {
  const { changeRecurrence } = usePageMetadataWrites();
  const now = useNow();
  const options = rrule ? parseRrule(rrule) : null;
  const presets = computePresets(page.scheduledStart ? parseLocalISO(page.scheduledStart) : now);
  const activePresetId = options
    ? (presets.find((p) => shapesMatch(options, p.options))?.id ?? null)
    : null;
  const isCustomShape = options !== null && activePresetId === null;

  function pick(preset: Preset) {
    const next = presetRrule(preset, options);
    if (next) void changeRecurrence(page, next);
  }

  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger className="gap-2">
        <Repeat2 aria-hidden />
        Repeat
      </ContextMenuSubTrigger>
      <ContextMenuSubContent>
        <CheckedItem
          checked={options === null}
          label="Does not repeat"
          onSelect={() => {
            if (options) onStopRepeating();
          }}
        />
        {presets.map((preset) => (
          <CheckedItem
            checked={preset.id === activePresetId}
            key={preset.id}
            label={preset.label}
            onSelect={() => pick(preset)}
          />
        ))}
        <CheckedItem checked={isCustomShape} label="Custom…" onSelect={onCustom} />
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}
