// The destructive Delete-All-Data flow lives in Data settings (data-lifecycle
// coherence + safety-adjacency to Export).

import { SettingsView } from "@/shared/components/SettingsGroup";

import { GeneralSettingsAbout } from "./GeneralSettingsAbout";
import { GeneralSettingsFeedback } from "./GeneralSettingsFeedback";
import { GeneralSettingsPreferences } from "./GeneralSettingsPreferences";

export function GeneralSettings() {
  return (
    <SettingsView title="General">
      <GeneralSettingsAbout />
      <GeneralSettingsPreferences />
      <GeneralSettingsFeedback />
    </SettingsView>
  );
}
