// The destructive Delete-All-Data flow lives in Data settings (data-lifecycle
// coherence + safety-adjacency to Export).

import { useState } from "react";

import { ConfirmDialog } from "@/components/ui/confirm-dialog";

import { resetPreferences } from "../utils/resetPreferences";
import { GeneralSettingsAbout } from "./GeneralSettingsAbout";
import { GeneralSettingsFeedback } from "./GeneralSettingsFeedback";
import { GeneralSettingsPreferences } from "./GeneralSettingsPreferences";

export function GeneralSettings() {
  return (
    <div className="max-w-settings">
      <GeneralSettingsAbout />
      <GeneralSettingsPreferences />
      <GeneralSettingsFeedback />
      <ResetPreferencesRow />
    </div>
  );
}

function ResetPreferencesRow() {
  const [confirming, setConfirming] = useState(false);

  return (
    <section className="mb-8">
      <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-card px-4 py-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">Reset preferences</p>
          <p className="text-xs text-muted-foreground">
            Returns every setting to its default. Your pages are not touched.
          </p>
        </div>
        <button
          className="shrink-0 rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium text-destructive transition-colors hover:bg-accent"
          onClick={() => setConfirming(true)}
        >
          Reset
        </button>
      </div>
      <ConfirmDialog
        confirmLabel="Reset"
        description="Theme, text sizes, density, the calendar, week start, default folder and reminders go back to their defaults."
        onConfirm={resetPreferences}
        onOpenChange={setConfirming}
        open={confirming}
        title="Reset preferences?"
        variant="destructive"
      />
    </section>
  );
}
