import { formatClockTime, type NotificationHistoryEntry } from "@pikos/core";
import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { Notice } from "@/shared/components/Notice";
import { LEAD_TIME_OPTIONS } from "@/shared/components/ReminderDropdown";
import {
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsView,
} from "@/shared/components/SettingsGroup";
import { IS_MACOS } from "@/shared/constants/platform";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { useUI } from "@/shared/context/UIContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { createLogger } from "@/shared/logger";
import { getPlatform } from "@/shared/platform";

import { NotificationHistory } from "./NotificationHistory";
import { SettingPicker } from "./SettingPicker";

const log = createLogger("NotificationSettings");

/** Enough to cover the log's 30-day retention for a normal week of reminders
 *  without turning the settings panel into an unbounded list. */
const HISTORY_LIMIT = 50;

const HOUR_PICKER_OPTIONS = Array.from({ length: 24 }, (_, hour) => ({
  id: `${String(hour).padStart(2, "0")}:00`,
  get label() {
    return formatClockTime(hour, 0);
  },
}));

export function NotificationSettings() {
  const {
    defaultReminderMinutes,
    notificationsEnabled,
    overdueAlerts,
    quietHoursEnabled,
    quietHoursEnd,
    quietHoursStart,
    setDefaultReminderMinutes,
    setNotificationsEnabled,
    setOverdueAlerts,
    setQuietHoursEnabled,
    setQuietHoursEnd,
    setQuietHoursStart,
    setSummaryTime,
    summaryTime,
  } = useAppSettings();

  // `permissionError` is truthy when the OS permission request itself throws, distinct from "denied"
  // (a successful response with granted=false), which falls through to the "blocked" banner.
  const [permissionGranted, setPermissionGranted] = useState<boolean | null>(null);
  const [permissionError, setPermissionError] = useState(false);

  /** A Focus does this on the Mac, so the row stays only for someone already using it, and until
   *  Reminders closes, so turning it off can be taken back. */
  const [offersQuietHours] = useState(!IS_MACOS || quietHoursEnabled);

  const { storage } = useWorkspace();
  const ui = useUI();
  const [history, setHistory] = useState<NotificationHistoryEntry[]>([]);

  /** The scheduler writes the log from Rust on its own tick, so the panel only shows a snapshot; hence
   *  the explicit refresh. A promise chain, not `await`: the mount effect calls it, and react-compiler
   *  needs the state update in a callback rather than the effect body. */
  function loadHistory(): Promise<void> {
    if (!storage) return Promise.resolve();
    return storage
      .listNotificationHistory(HISTORY_LIMIT)
      .then(setHistory)
      .catch((e: unknown) => {
        // Nothing here is load-bearing for the settings the user came for, so a
        // failed read leaves the section empty rather than taking the panel down.
        log.warn("loadHistory failed", e);
      });
  }

  /** `null` is the platform's "can't tell you" (browser preview, or an OS with no such permission),
   *  surfaced as a warning since the user expected notifications to work. Promise chain as above. */
  function checkPermission(): Promise<boolean | null> {
    return getPlatform()
      .checkNotificationPermission()
      .then((granted) => {
        if (granted === null) log.warn("checkPermission unavailable on this platform");
        setPermissionGranted(granted);
        return granted;
      });
  }

  // Asked again on each return to the window, since the setting is changed in System Settings.
  useEffect(() => {
    function recheck() {
      void checkPermission();
    }

    recheck();
    window.addEventListener("focus", recheck);
    return () => window.removeEventListener("focus", recheck);
  }, []);

  useEffect(() => {
    void loadHistory();
  }, [storage]);

  function handleOpenPage(pageId: string) {
    ui.setSettingsOpen(false);
    ui.openPage(pageId);
  }

  function handleOpenNotificationSettings() {
    getPlatform()
      .openNotificationSettings()
      .catch((e: unknown) => {
        log.warn("openNotificationSettings failed", e);
      });
  }

  async function handleRequestPermission() {
    try {
      const granted = await getPlatform().requestNotificationPermission();
      log.info(`Permission request: ${granted ? "granted" : "denied"}`);
      setPermissionGranted(granted);
      setPermissionError(false);
    } catch (e) {
      log.error("requestPermission failed", e);
      setPermissionError(true);
    }
  }

  /** Always asks rather than checking first: an unanswered macOS prompt reads as allowed to
   *  the check, and the request itself is a no-op for someone who has already answered. */
  async function handleToggleEnabled(enabled: boolean) {
    setNotificationsEnabled(enabled);
    if (enabled) await handleRequestPermission();
  }

  async function handleToggleDailySummary(enabled: boolean) {
    setOverdueAlerts(enabled);
    if (enabled) await handleRequestPermission();
  }

  const disabled = !notificationsEnabled;

  return (
    <SettingsView
      intro="Desktop reminders for scheduled pages. Notifications are fully local. Nothing leaves your device."
      title="Reminders"
    >
      {permissionError && (
        <Notice
          actions={
            <Button onClick={() => void handleRequestPermission()} variant="raised">
              Try again
            </Button>
          }
          onDismiss={() => setPermissionError(false)}
          title="Couldn’t request notification permission"
          tone="error"
        >
          Pikos asked your system for permission and the request failed. Try again, or grant
          permission manually in System Settings → Notifications → Pikos.
        </Notice>
      )}

      {permissionGranted === false && (
        <Notice
          actions={
            <Button onClick={() => void handleRequestPermission()} variant="raised">
              Open System Settings
            </Button>
          }
          title="Notifications blocked by your system"
          tone="warning"
        >
          Pikos can’t send desktop notifications until you allow them in your system settings.
        </Notice>
      )}

      <SettingsGroup>
        <SettingsCard>
          <SettingsRow
            description="Sends a desktop reminder before each scheduled page."
            htmlFor="notifications-enabled"
            label="Send reminders"
          >
            <Switch
              checked={notificationsEnabled}
              id="notifications-enabled"
              onCheckedChange={(v) => void handleToggleEnabled(v)}
            />
          </SettingsRow>

          <div className={cn("transition-opacity", disabled && "pointer-events-none opacity-40")}>
            <SettingsRow
              description="Applies to every scheduled page that doesn’t set its own."
              label="Default reminder"
            >
              <SettingPicker
                label="Default reminder"
                listClassName="min-w-40"
                onChange={setDefaultReminderMinutes}
                options={LEAD_TIME_OPTIONS}
                value={defaultReminderMinutes}
              />
            </SettingsRow>

            <SettingsRow
              className={cn(overdueAlerts && "pb-[4px]")}
              description={
                quietHoursEnabled
                  ? "Sends one notification a day with today’s schedule and overdue pages. Held until quiet hours end."
                  : "Sends one notification a day with today’s schedule and overdue pages."
              }
              htmlFor="notifications-daily-summary"
              label="Daily summary"
            >
              <Switch
                checked={overdueAlerts}
                id="notifications-daily-summary"
                onCheckedChange={(v) => void handleToggleDailySummary(v)}
              />
            </SettingsRow>
            {overdueAlerts && (
              <SubRow>
                <span className="text-sm text-text-secondary">Send at</span>
                <SettingPicker
                  label="Daily summary time"
                  onChange={setSummaryTime}
                  options={HOUR_PICKER_OPTIONS}
                  value={summaryTime}
                />
              </SubRow>
            )}

            {offersQuietHours && (
              <SettingsRow
                className={cn(quietHoursEnabled && "pb-[4px]")}
                description="Holds notifications back during a time window."
                htmlFor="notifications-quiet-hours"
                label="Quiet hours"
              >
                <Switch
                  checked={quietHoursEnabled}
                  id="notifications-quiet-hours"
                  onCheckedChange={setQuietHoursEnabled}
                />
              </SettingsRow>
            )}
            {quietHoursEnabled && (
              <SubRow>
                <SettingPicker
                  label="Quiet hours start"
                  onChange={setQuietHoursStart}
                  options={HOUR_PICKER_OPTIONS}
                  value={quietHoursStart}
                />
                <span className="text-sm text-text-secondary">to</span>
                <SettingPicker
                  label="Quiet hours end"
                  onChange={setQuietHoursEnd}
                  options={HOUR_PICKER_OPTIONS}
                  value={quietHoursEnd}
                />
              </SubRow>
            )}
          </div>
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup
        action={
          <Button
            aria-label="Refresh recent reminders"
            onClick={() => void loadHistory()}
            size="icon"
            variant="ghost"
          >
            <RefreshCw className="size-3.5" />
          </Button>
        }
        description="What Pikos sent you over the last 30 days, including anything that wasn’t shown."
        title="Recent reminders"
      >
        <SettingsCard>
          <NotificationHistory
            entries={history}
            onOpenNotificationSettings={handleOpenNotificationSettings}
            onOpenPage={handleOpenPage}
          />
        </SettingsCard>
      </SettingsGroup>
    </SettingsView>
  );
}

/** A setting's second line, under the row it belongs to: Daily summary's time, quiet hours' window. */
function SubRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-[8px] px-[calc(14px*var(--ui-text-scale,1))] pt-[2px] pb-[10px]">
      {children}
    </div>
  );
}
