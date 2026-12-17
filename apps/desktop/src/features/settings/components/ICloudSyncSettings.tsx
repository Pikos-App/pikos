import { Check, CircleAlert, Copy, ExternalLink } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsRowStatus,
  SettingsView,
} from "@/shared/components/SettingsGroup";
import { getPlatform } from "@/shared/platform";

import { ICLOUD_ACTION_LABELS, useICloudSync } from "../hooks/useICloudSync";

const PRIVACY_NOTE =
  "Sync stays off until you turn it on. Apple can read what syncs unless Advanced Data Protection is on for your Apple ID.";
const ADVANCED_DATA_PROTECTION_URL = "https://support.apple.com/en-us/108756";

export function ICloudSyncSettings() {
  const { act, copyReport, error, setOn, state } = useICloudSync();
  const [copied, setCopied] = useState(false);
  const action = state && state.action !== "none" ? ICLOUD_ACTION_LABELS[state.action] : null;

  async function handleCopyReport() {
    const isCopied = await copyReport();
    if (!isCopied) return;

    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <SettingsView
      intro="Keeps your pages the same on every device signed in to your iCloud account."
      title="iCloud"
    >
      <SettingsGroup
        footer={
          <p className="px-[calc(14px*var(--ui-text-scale,1))] text-sm leading-[calc(17px*var(--ui-text-scale,1))] text-text-tertiary">
            {PRIVACY_NOTE}{" "}
            <button
              className="inline-flex items-center gap-[3px] rounded-sm font-medium whitespace-nowrap text-action focus-ring hover:underline"
              onClick={() => void getPlatform().openExternal(ADVANCED_DATA_PROTECTION_URL)}
            >
              How to turn on Advanced Data Protection <ExternalLink className="size-3" />
            </button>
          </p>
        }
      >
        <SettingsCard>
          <SettingsRow description={state?.text} htmlFor="icloud-sync" label="Sync with iCloud">
            <Switch
              checked={state?.on ?? false}
              disabled={state === null}
              id="icloud-sync"
              onCheckedChange={(on) => void setOn(on)}
            />
          </SettingsRow>
          {error && (
            <SettingsRowStatus icon={<CircleAlert className="size-3.5" />}>
              {error}
            </SettingsRowStatus>
          )}
          {action && (
            <div className="px-[calc(14px*var(--ui-text-scale,1))] pb-[10px]">
              <Button onClick={() => void act()} variant="raised">
                {action}
              </Button>
            </div>
          )}
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup>
        <SettingsCard>
          <SettingsRow
            description="Copies this Mac's sync state and log, with no page titles or text, to paste into a message."
            label="Sync report"
          >
            <Button onClick={() => void handleCopyReport()} variant="raised">
              {copied ? (
                <Check className="size-3.5 text-text-secondary" />
              ) : (
                <Copy className="size-3.5 text-text-secondary" />
              )}
              {copied ? "Copied" : "Copy"}
            </Button>
          </SettingsRow>
        </SettingsCard>
      </SettingsGroup>
    </SettingsView>
  );
}
