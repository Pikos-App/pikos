// The user-facing "Delete All Data" action lives in Data settings, not here.

import type { SeedScenario } from "@seeds/seedLoaders";
import { FileText } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import {
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsView,
} from "@/shared/components/SettingsGroup";
import { useUI } from "@/shared/context/UIContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { createLogger } from "@/shared/logger";
import { getPlatform } from "@/shared/platform";

const logger = createLogger("DeveloperSettings");

const SEED_SCENARIOS: { id: SeedScenario; label: string; description: string }[] = [
  {
    description: "Default onboarding content for first launch.",
    id: "tutorial",
    label: "Tutorial",
  },
  {
    description:
      "Every node and mark, long documents, RTL/CJK/emoji and very long titles, search probes, a dated journal.",
    id: "editor",
    label: "Editor",
  },
  {
    description:
      "This week’s overlap ramp, four weeks of layout fixtures, repeating pages in every rule shape with done, skipped and moved occurrences, and reminders that fire over the next few minutes.",
    id: "calendar",
    label: "Calendar",
  },
  {
    description:
      "One of everything: a realistic week with mock calendar sync, nested folders, subpages, trash, focus sessions, completion history and reminders.",
    id: "wide",
    label: "Wide",
  },
  {
    description:
      "Two years of use: ~2,400 pages, nested folders, series with hundreds of completions, focus history, a full trash. Takes a while.",
    id: "deep",
    label: "Deep",
  },
  {
    description:
      "Realistic data plus a mock external-calendar sync (no network): synced folders, a cross-zone event, all-day, a recurring series, and a detached page.",
    id: "synced",
    label: "Mock calendar sync",
  },
];

export function DeveloperSettings() {
  const { resetAndSeed, workspace } = useWorkspace();
  const { setSettingsOpen } = useUI();
  const [pending, setPending] = useState<SeedScenario | null>(null);
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<string | null>(null);
  const [logError, setLogError] = useState(false);

  async function handleSeed(scenario: SeedScenario) {
    if (!workspace) return;
    setRunning(true);
    setLog(null);
    try {
      await resetAndSeed(scenario);
      setSettingsOpen(false);
    } catch (e: unknown) {
      setLog(String(e));
      setLogError(true);
    } finally {
      setRunning(false);
    }
  }

  async function handleConfirm() {
    if (!pending) return;
    const scenario = pending;
    setPending(null);
    await handleSeed(scenario);
  }

  async function handleOpenLogs() {
    try {
      await getPlatform().openLogFile();
    } catch (err) {
      logger.warn("open logs failed", err);
    }
  }

  return (
    <SettingsView
      intro="Seed scripts for development. For destructive actions affecting all data, see Your data → Danger zone."
      title="Developer tools"
    >
      <SettingsGroup>
        <SettingsCard>
          {SEED_SCENARIOS.map((s) => (
            <SettingsRow description={s.description} key={s.id} label={s.label}>
              <Button
                aria-label={`Seed ${s.label}`}
                disabled={running || !workspace}
                onClick={() => setPending(s.id)}
                variant="raised"
              >
                Seed
              </Button>
            </SettingsRow>
          ))}
        </SettingsCard>
        {running && <p className="animate-pulse px-[14px] text-sm text-text-secondary">Running…</p>}
        {log && !running && (
          <pre
            className={cn(
              "rounded-lg p-[12px] font-mono text-sm whitespace-pre-wrap",
              logError
                ? "bg-[color-mix(in_srgb,var(--status-overdue)_9%,transparent)] text-overdue"
                : "bg-surface-chip text-text-secondary"
            )}
          >
            {log}
          </pre>
        )}
      </SettingsGroup>

      <SettingsGroup>
        <SettingsCard>
          <SettingsRow description="Useful for filing bug reports." label="Logs">
            <Button onClick={() => void handleOpenLogs()} variant="raised">
              <FileText className="size-3.5 text-text-secondary" />
              View
            </Button>
          </SettingsRow>
        </SettingsCard>
      </SettingsGroup>

      <ConfirmDialog
        action={{
          label: "Replace data",
          onSelect: () => void handleConfirm(),
          tone: "destructive",
        }}
        description={`The current database will be wiped and replaced with the “${pending ?? ""}” seed data. You can’t undo this action.`}
        onOpenChange={(o) => !o && setPending(null)}
        open={pending !== null}
        title={`Seed with “${pending ?? ""}” data?`}
      />
    </SettingsView>
  );
}
