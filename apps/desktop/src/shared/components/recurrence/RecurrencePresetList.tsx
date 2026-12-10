import { Check, ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

import type { Preset } from "./recurrenceConstants";

export interface RecurrencePresetListProps {
  presets: Preset[];
  activePresetId: string | null;
  hasRule: boolean;
  isCustomShape: boolean;
  customVisible: boolean;
  onSelectNone: () => void;
  onSelectPreset: (preset: Preset) => void;
  onToggleCustom: () => void;
}

interface PresetRowProps {
  label: string;
  isActive: boolean;
  onSelect: () => void;
}

function PresetRow({ isActive, label, onSelect }: PresetRowProps) {
  return (
    <button
      aria-pressed={isActive}
      className={cn(
        "flex w-full items-center justify-between px-3 py-1.5 text-left text-sm transition-colors",
        isActive
          ? "font-medium text-foreground"
          : "text-muted-foreground hover:bg-accent hover:text-foreground"
      )}
      onClick={onSelect}
      type="button"
    >
      <span>{label}</span>
      {isActive && (
        <Check
          aria-hidden="true"
          className="shrink-0 text-foreground"
          size={12}
          strokeWidth={2.5}
        />
      )}
    </button>
  );
}

export function RecurrencePresetList({
  activePresetId,
  customVisible,
  hasRule,
  isCustomShape,
  onSelectNone,
  onSelectPreset,
  onToggleCustom,
  presets,
}: RecurrencePresetListProps) {
  if (presets.length === 0) return null;

  return (
    <div className="flex flex-col py-1">
      <PresetRow isActive={!hasRule} label="Does not repeat" onSelect={onSelectNone} />
      {presets.map((preset) => (
        <PresetRow
          isActive={activePresetId === preset.id}
          key={preset.id}
          label={preset.label}
          onSelect={() => onSelectPreset(preset)}
        />
      ))}

      <div className="my-1 border-t border-border/40" />
      <button
        aria-expanded={customVisible}
        className={cn(
          "flex w-full items-center justify-between px-3 py-1.5 text-left text-sm transition-colors",
          isCustomShape
            ? "font-medium text-foreground"
            : "text-muted-foreground hover:bg-accent hover:text-foreground"
        )}
        onClick={onToggleCustom}
        type="button"
      >
        <span>Custom…</span>
        {isCustomShape ? (
          <Check
            aria-hidden="true"
            className="shrink-0 text-foreground"
            size={12}
            strokeWidth={2.5}
          />
        ) : (
          <ChevronDown
            aria-hidden="true"
            className={cn("transition-transform", customVisible && "rotate-180")}
            size={12}
          />
        )}
      </button>
    </div>
  );
}
