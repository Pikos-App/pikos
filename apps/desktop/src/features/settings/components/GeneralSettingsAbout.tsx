import { CircleAlert, CircleCheck, ExternalLink, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { SettingsCard, SettingsGroup, SettingsRow } from "@/shared/components/SettingsGroup";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { useUpdate } from "@/shared/context/UpdateContext";
import { getPlatform } from "@/shared/platform";

export function GeneralSettingsAbout() {
  const updater = useUpdate();
  const { autoUpdateEnabled, setAutoUpdateEnabled } = useAppSettings();
  const { status } = updater;

  return (
    <SettingsGroup
      footer={
        <>
          <FooterLink href="https://pikos.app">Website</FooterLink>
          <FooterLink href="https://pikos.app/release-notes">Release notes</FooterLink>
        </>
      }
      title="About"
    >
      <SettingsCard>
        <SettingsRow
          className="gap-[12px]"
          description={
            <>
              <p>
                Version {__APP_VERSION__}
                {import.meta.env.DEV && " (dev)"}
              </p>
              {status.state === "checking" ? (
                <p className="mt-[4px] flex items-center gap-[6px]">
                  <Loader2 className="size-3.5 animate-spin text-text-tertiary" />
                  Checking for updates…
                </p>
              ) : status.state === "up-to-date" ? (
                <p className="mt-[4px] flex items-center gap-[6px]">
                  <CircleCheck className="size-3.5 text-status-done" />
                  You’re on the latest version
                </p>
              ) : status.state === "error" ? (
                <p className="mt-[4px] flex items-start gap-[6px] text-overdue">
                  <CircleAlert className="mt-[1.5px] size-3.5 shrink-0" />
                  {status.message}
                </p>
              ) : null}
            </>
          }
          label="Pikos"
          leading={
            <img
              alt=""
              className="size-[calc(32px*var(--ui-text-scale,1))] shrink-0 rounded-lg bg-surface-raised p-[3px] shadow-[0_0_0_0.5px_var(--border-hairline-strong)]"
              src="/pikos-symbol.svg"
            />
          }
        >
          <Button
            disabled={status.state === "checking"}
            onClick={() => updater.checkForUpdates()}
            variant="raised"
          >
            Check now
          </Button>
        </SettingsRow>
        <SettingsRow htmlFor="general-auto-updates" label="Check for updates automatically">
          <Switch
            checked={autoUpdateEnabled}
            id="general-auto-updates"
            onCheckedChange={setAutoUpdateEnabled}
          />
        </SettingsRow>
      </SettingsCard>
    </SettingsGroup>
  );
}

/** A quiet link under the card rather than a row in it, since it leaves the app. */
function FooterLink({ children, href }: { children: string; href: string }) {
  return (
    <button
      className="inline-flex h-[calc(24px*var(--ui-text-scale,1))] items-center gap-[4px] rounded-md px-[8px] text-sm text-text-secondary focus-ring first:pl-[calc(14px*var(--ui-text-scale,1))] hover:text-foreground"
      onClick={() => void getPlatform().openExternal(href)}
    >
      {children}
      <ExternalLink className="size-3 text-text-tertiary" />
    </button>
  );
}
