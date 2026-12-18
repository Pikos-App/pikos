import { SettingsRow } from "@/shared/components/SettingsGroup";

import { SettingPicker } from "./SettingPicker";

interface SettingSelectProps<T extends string | number> {
  label: string;
  description?: React.ReactNode;
  options: readonly { id: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}

/** A settings row whose choices are too many for `SettingChoice`'s segmented control. */
export function SettingSelect<T extends string | number>({
  description,
  label,
  onChange,
  options,
  value,
}: SettingSelectProps<T>) {
  return (
    <SettingsRow description={description} label={label}>
      <SettingPicker
        label={label}
        listClassName="min-w-24"
        onChange={onChange}
        options={options}
        value={value}
      />
    </SettingsRow>
  );
}
