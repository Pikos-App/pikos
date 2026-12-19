import { ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";
import { MenuItemCheck } from "@/shared/components/MenuItemCheck";
import { SettingsCard } from "@/shared/components/SettingsGroup";

import type { Preset } from "./recurrenceConstants";

export interface RecurrencePresetListProps {
  presets: Preset[];
  activePresetId: string | null;
  hasRule: boolean;
  onSelectNone: () => void;
  onSelectPreset: (preset: Preset) => void;
}

/** A choice in a repeat card: a dense row the whole width of its card, whose hover fill takes the
 *  card's corner where it meets one. */
export const RECURRENCE_OPTION_CLASS =
  "relative flex min-h-[calc(30px*var(--ui-text-scale,1))] w-full items-center gap-[calc(8px*var(--ui-text-scale,1))] px-[calc(10px*var(--ui-text-scale,1))] text-left text-base text-foreground focus-ring transition-colors first:rounded-t-md last:rounded-b-md hover:bg-surface-popover-hover";

function PresetRow({
  isActive,
  label,
  onSelect,
}: {
  isActive: boolean;
  label: string;
  onSelect: () => void;
}) {
  return (
    <button
      aria-pressed={isActive}
      className={RECURRENCE_OPTION_CLASS}
      data-settings-row
      onClick={onSelect}
      type="button"
    >
      <MenuItemCheck checked={isActive} />
      <span>{label}</span>
    </button>
  );
}

export function RecurrencePresetList({
  activePresetId,
  hasRule,
  onSelectNone,
  onSelectPreset,
  presets,
}: RecurrencePresetListProps) {
  if (presets.length === 0) return null;

  return (
    <SettingsCard dense>
      <PresetRow isActive={!hasRule} label="Does not repeat" onSelect={onSelectNone} />
      {presets.map((preset) => (
        <PresetRow
          isActive={activePresetId === preset.id}
          key={preset.id}
          label={preset.label}
          onSelect={() => onSelectPreset(preset)}
        />
      ))}
    </SettingsCard>
  );
}

/** The row that opens the custom editor, heading its card. A custom rule that is set takes the
 *  check, as a preset does. */
export function RecurrenceCustomToggle({
  customVisible,
  isCustomShape,
  onToggleCustom,
}: {
  customVisible: boolean;
  isCustomShape: boolean;
  onToggleCustom: () => void;
}) {
  return (
    <button
      aria-expanded={customVisible}
      className={cn(RECURRENCE_OPTION_CLASS, customVisible && "rounded-b-none")}
      data-settings-row
      onClick={onToggleCustom}
      type="button"
    >
      <MenuItemCheck checked={isCustomShape} />
      <span className="flex-1">Custom…</span>
      {!isCustomShape && (
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-3 text-text-tertiary transition-transform",
            customVisible && "rotate-180"
          )}
        />
      )}
    </button>
  );
}
