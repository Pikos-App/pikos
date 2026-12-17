import { Bug, Check, Copy, ExternalLink, FileText } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { SettingsCard, SettingsGroup, SettingsRow } from "@/shared/components/SettingsGroup";
import { IS_MACOS } from "@/shared/constants/platform";
import { createLogger } from "@/shared/logger";
import { getPlatform } from "@/shared/platform";

const log = createLogger("GeneralSettingsFeedback");

export function GeneralSettingsFeedback() {
  return (
    <SettingsGroup
      description="Found a bug or have a suggestion? I'd love to hear from you."
      title="Feedback"
    >
      <SettingsCard>
        <CopyEmailRow />
        <SettingsRow
          description="Opens pikos.app with your version info pre-filled."
          label="Report a bug"
        >
          <Button
            onClick={() => {
              const os = IS_MACOS ? "macOS" : "Linux";
              const params = new URLSearchParams({ os, version: __APP_VERSION__ });
              void getPlatform().openExternal(`https://pikos.app/bugs?${params.toString()}`);
            }}
            variant="raised"
          >
            <Bug className="size-3.5 text-text-secondary" />
            Report
          </Button>
        </SettingsRow>
        <SettingsRow
          description="Opens pikos.log so you can review and copy what to share."
          label="Open log file"
        >
          <Button onClick={() => void handleOpenLogFile()} variant="raised">
            <FileText className="size-3.5 text-text-secondary" />
            Open
          </Button>
        </SettingsRow>
        <SettingsRow
          description={
            __PIKOS_ICLOUD_SYNC__
              ? "What Pikos stores, and that it stays on this device unless you turn on iCloud sync."
              : "What Pikos stores, and that it stays on this device."
          }
          label="Privacy"
        >
          <Button
            aria-label="Open the privacy page"
            onClick={() => void getPlatform().openExternal("https://pikos.app/privacy")}
            variant="raised"
          >
            <ExternalLink className="size-3.5 text-text-secondary" />
            Open
          </Button>
        </SettingsRow>
      </SettingsCard>
    </SettingsGroup>
  );
}

async function handleOpenLogFile() {
  try {
    await getPlatform().openLogFile();
  } catch (err) {
    log.warn("open log file failed", err);
  }
}

function CopyEmailRow() {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText("hello@pikos.app");
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      log.warn("clipboard write failed", err);
    }
  }

  return (
    <SettingsRow description="hello@pikos.app" label="Send feedback">
      <Button onClick={() => void handleCopy()} variant="raised">
        {copied ? (
          <Check className="size-3.5 text-text-secondary" />
        ) : (
          <Copy className="size-3.5 text-text-secondary" />
        )}
        {copied ? "Copied" : "Copy email"}
      </Button>
    </SettingsRow>
  );
}
