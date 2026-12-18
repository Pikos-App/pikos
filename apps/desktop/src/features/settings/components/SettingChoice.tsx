import { cn } from "@/lib/utils";
import { SEGMENT_TRACK_ON_CARD_CLASS, segmentClass } from "@/shared/components/segmented";
import { SettingsRow } from "@/shared/components/SettingsGroup";

interface SettingChoiceProps<T extends string | number> {
  label: string;
  description?: string;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

/** A row whose few choices sit in the toolbar's segmented control, 24pt tall like a button. */
export function SettingChoice<T extends string | number>({
  description,
  label,
  onChange,
  options,
  value,
}: SettingChoiceProps<T>) {
  return (
    <SettingsRow description={description} label={label}>
      <div aria-label={label} className={SEGMENT_TRACK_ON_CARD_CLASS} role="group">
        {options.map((opt) => (
          <button
            aria-pressed={value === opt.id}
            className={cn(
              segmentClass(value === opt.id),
              "h-[calc(20px*var(--ui-text-scale,1))] px-[calc(9px*var(--ui-text-scale,1))] text-sm font-medium"
            )}
            key={String(opt.id)}
            onClick={() => onChange(opt.id)}
          >
            <span className="label-lift">{opt.label}</span>
          </button>
        ))}
      </div>
    </SettingsRow>
  );
}
