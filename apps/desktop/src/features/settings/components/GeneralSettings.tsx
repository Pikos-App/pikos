// The destructive Delete-All-Data flow lives in Data settings (data-lifecycle
// coherence + safety-adjacency to Export).

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsView,
} from "@/shared/components/SettingsGroup";

import { resetPreferences } from "../utils/resetPreferences";
import { GeneralSettingsAbout } from "./GeneralSettingsAbout";
import { GeneralSettingsFeedback } from "./GeneralSettingsFeedback";
import { GeneralSettingsPreferences } from "./GeneralSettingsPreferences";

export function GeneralSettings() {
  return (
    <SettingsView title="General">
      <GeneralSettingsAbout />
      <GeneralSettingsPreferences />
      <GeneralSettingsFeedback />
      <ResetPreferencesGroup />
    </SettingsView>
  );
}

function ResetPreferencesGroup() {
  const [confirming, setConfirming] = useState(false);

  return (
    <SettingsGroup>
      <SettingsCard>
        <SettingsRow
          description="Returns every setting to its default. Your pages are not touched."
          label="Reset preferences"
        >
          <Button
            className="text-destructive-raised"
            onClick={() => setConfirming(true)}
            variant="raised"
          >
            Reset
          </Button>
        </SettingsRow>
      </SettingsCard>
      <ConfirmDialog
        confirmLabel="Reset"
        description="Theme, text sizes, density, the calendar, week start, default folder and reminders go back to their defaults."
        onConfirm={resetPreferences}
        onOpenChange={setConfirming}
        open={confirming}
        title="Reset preferences?"
      />
    </SettingsGroup>
  );
}
