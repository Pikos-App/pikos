import type { ExportedFile, WorkspaceExportFormat } from "@pikos/core";
import { storageErrorUserMessage, toStorageError } from "@pikos/core";
import { Download, Loader2, Trash2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { TypedConfirmDialog } from "@/components/ui/typed-confirm-dialog";
import {
  ImportSection,
  ImportShortfallNote,
  ImportSupportLink,
  LastImportNote,
} from "@/features/import";
import type { ImportButton, ImportState, LastImportResult } from "@/features/import";
import { deleteAllData } from "@/lib/data/deleteAllData";
import {
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsView,
} from "@/shared/components/SettingsGroup";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { usePages } from "@/shared/context/PagesContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { useStillGoing } from "@/shared/hooks/useStillGoing";
import { createLogger } from "@/shared/logger";
import { getPlatform } from "@/shared/platform";

import { type ICloudSync, useICloudSync } from "../hooks/useICloudSync";
import { RestoreSection } from "./RestoreSection";
import { lossWarning, NOTHING_UNSENT, unsentChanges } from "./unsentChanges";
import { UnsentChangesNotice } from "./UnsentChangesNotice";
import { UsageStats } from "./UsageStats";
import type { UsageStatsData } from "./UsageStats";

const log = createLogger("DataSettings");

/** Worded as the phone's, so the two apps warn the same way. */
const DELETE_ALL_WARNING =
  "Deletes every page, folder, tag, setting and calendar connection on this device for good, so back up first if you want a copy.";

const ICLOUD_COPY_STAYS =
  " The copy in iCloud stays, and iCloud sync turns off on this device until you turn it on again.";

type ExportState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "done"; exported: ExportedFile }
  | { status: "error"; message: string };

function ExportRow({
  description,
  disabled,
  label,
  onExport,
  state,
}: {
  description: string;
  disabled: boolean;
  label: string;
  onExport: () => void;
  state: ExportState;
}) {
  const saving = state.status === "saving";
  const done = state.status === "done";
  const stillSaving = useStillGoing(saving);

  return (
    <SettingsRow
      description={
        saving ? (
          <span className="flex items-center gap-[5px]" role="status">
            <Loader2 className="size-3.5 shrink-0 animate-spin" />
            {stillSaving
              ? "Still saving to Downloads. A large workspace takes a while."
              : "Saving to Downloads…"}
          </span>
        ) : done && state.exported.shortfall ? (
          <span role="status">Saved to Downloads. {state.exported.shortfall}</span>
        ) : done ? (
          <span className="block truncate">Saved to Downloads</span>
        ) : state.status === "error" ? (
          <span className="text-overdue">{state.message}</span>
        ) : (
          description
        )
      }
      label={label}
    >
      {done && (
        <Button onClick={() => void getPlatform().revealInDir(state.exported.path)} variant="ghost">
          Show in Finder
        </Button>
      )}
      <Button
        aria-label={`Export ${label}`}
        disabled={disabled || saving}
        onClick={onExport}
        variant="raised"
      >
        <Download className="size-3.5 text-text-secondary" />
        Export
      </Button>
    </SettingsRow>
  );
}

interface DataSettingsProps {
  claimImportReturnFocus: (button: ImportButton) => boolean;
  importState: ImportState;
  lastImportResult: LastImportResult | null;
  onClearImport: () => void;
  onUndoImport: () => Promise<void>;
  parseMarkdownDir: (dirPath: string) => Promise<void>;
  parseCSVFile: (content: string) => void;
  resetImport: () => void;
  usageStats: UsageStatsData | null;
}

export function DataSettings(props: DataSettingsProps) {
  return __PIKOS_ICLOUD_SYNC__ ? (
    <SyncedDataSettings {...props} />
  ) : (
    <DataSettingsPanel {...props} sync={null} />
  );
}

/** Mounted only in a build with iCloud sync, since reading the state fails in one without it. */
function SyncedDataSettings(props: DataSettingsProps) {
  const sync = useICloudSync();

  return <DataSettingsPanel {...props} sync={sync} />;
}

function DataSettingsPanel({
  claimImportReturnFocus,
  importState,
  lastImportResult,
  onClearImport,
  onUndoImport,
  parseCSVFile,
  parseMarkdownDir,
  resetImport,
  sync,
  usageStats,
}: DataSettingsProps & { sync: ICloudSync | null }) {
  const { storage, workspace } = useWorkspace();
  const { notificationsEnabled } = useAppSettings();
  const { folders } = usePages();
  const { showNotice } = useUndoDelete();
  const [sqliteExport, setSqliteExport] = useState<ExportState>({ status: "idle" });
  const [csvExport, setCsvExport] = useState<ExportState>({ status: "idle" });
  const [markdownExport, setMarkdownExport] = useState<ExportState>({ status: "idle" });
  const [icsExport, setIcsExport] = useState<ExportState>({ status: "idle" });
  const [includeSynced, setIncludeSynced] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const unsent = sync ? unsentChanges(sync) : NOTHING_UNSENT;
  const hasSyncedCalendar = folders.some((f) => f.isExternalCalendar);

  async function handleDeleteAll() {
    if (deleting || !storage) return;
    setDeleteOpen(false);
    if (unsent.isWaiting) return;

    setDeleting(true);
    showNotice("Deleting all data…", 5000);
    // Brief pause so the toast renders before relaunch tears down the WebView.
    await new Promise((r) => setTimeout(r, 800));
    try {
      await deleteAllData(storage);
      // On success, deleteAllData calls relaunch — no further UI needed.
    } catch (e) {
      log.error("deleteAllData failed", e);
      showNotice("Couldn’t delete data. Check disk permissions and try again.", 6000);
      setDeleting(false);
    }
  }

  async function runExport(
    setState: (next: ExportState) => void,
    verb: string,
    produce: () => Promise<ExportedFile>
  ) {
    setState({ status: "saving" });
    try {
      setState({ exported: await produce(), status: "done" });
    } catch (e: unknown) {
      log.error(`${verb} failed`, e);
      setState({ message: storageErrorUserMessage(toStorageError(e), verb), status: "error" });
    }
  }

  function exportAs(
    format: WorkspaceExportFormat,
    setState: (next: ExportState) => void,
    verb: string
  ) {
    void runExport(setState, verb, () => {
      if (!storage) throw new Error("Workspace not ready");
      return storage.exportWorkspace(format, { includeSynced });
    });
  }

  return (
    <SettingsView title="Your data">
      <SettingsGroup
        description={
          __PIKOS_ICLOUD_SYNC__
            ? "Your pages stay on this device unless you turn on iCloud sync."
            : "Your pages stay on this device."
        }
        title="Your workspace"
      >
        <UsageStats notificationsEnabled={notificationsEnabled} stats={usageStats} />
      </SettingsGroup>

      <SettingsGroup
        description={
          <>
            Bring your data from other apps into Pikos. <ImportSupportLink />
          </>
        }
        title="Import"
      >
        <ImportShortfallNote onDismiss={resetImport} state={importState} />
        {lastImportResult && (
          <LastImportNote
            onDismiss={onClearImport}
            onUndo={onUndoImport}
            result={lastImportResult}
          />
        )}
        <ImportSection
          claimReturnFocus={claimImportReturnFocus}
          parseCSVFile={parseCSVFile}
          parseMarkdownDir={parseMarkdownDir}
          reset={resetImport}
          state={importState}
          stuckNote={unsent.stuck && `${unsent.stuck.text} What you import waits too.`}
          waiting={unsent.isWaiting}
          waitingNote={unsent.waitingNote}
        />
      </SettingsGroup>

      {/* Renders nothing until there is a backup to put back. */}
      <RestoreSection storage={storage} unsent={unsent} />

      <SettingsGroup description="Download your data in different formats." title="Export">
        <SettingsCard>
          <ExportRow
            description="Your whole workspace as one SQLite file. Best for restoring data."
            disabled={!workspace}
            label="SQLite backup"
            onExport={() =>
              void runExport(setSqliteExport, "exporting your SQLite backup", async () => {
                if (!storage) throw new Error("Workspace not ready");
                return { path: await storage.backupDatabase() };
              })
            }
            state={sqliteExport}
          />
          <ExportRow
            description="Spreadsheet of all pages with metadata. Re-importable."
            disabled={!workspace}
            label="CSV"
            onExport={() => exportAs("csv", setCsvExport, "exporting your CSV")}
            state={csvExport}
          />
          <ExportRow
            description="Markdown files with YAML frontmatter. Obsidian-compatible."
            disabled={!workspace}
            label="Markdown"
            onExport={() => exportAs("markdown", setMarkdownExport, "exporting your Markdown")}
            state={markdownExport}
          />
          <ExportRow
            description="Scheduled pages as an .ics file. Opens in any calendar app."
            disabled={!workspace}
            label="Calendar (.ics)"
            onExport={() => exportAs("ics", setIcsExport, "exporting your calendar")}
            state={icsExport}
          />
          {hasSyncedCalendar && (
            <SettingsRow
              description="Adds events Pikos reads in from your connected calendars to the Markdown, CSV and calendar exports. Ones you’ve completed or edited are always included."
              htmlFor="export-include-synced"
              label="Include synced calendar events"
            >
              <Switch
                checked={includeSynced}
                id="export-include-synced"
                onCheckedChange={setIncludeSynced}
              />
            </SettingsRow>
          )}
        </SettingsCard>
      </SettingsGroup>

      {/* Lives here, not General: it sits next to Export (back up before you wipe). Quiet, as one red
          word, since the typed confirmation is what guards it. */}
      <SettingsGroup title="Danger zone">
        {sync?.state?.guard === "sending" && <UnsentChangesNotice state={sync.state} />}
        <SettingsCard>
          <SettingsRow description={DELETE_ALL_WARNING} label="Delete all data">
            <Button
              className="text-destructive-raised"
              disabled={deleting || unsent.isWaiting}
              onClick={() => setDeleteOpen(true)}
              variant="raised"
            >
              <Trash2 className="size-3.5" />
              Delete
            </Button>
          </SettingsRow>
        </SettingsCard>
      </SettingsGroup>

      <TypedConfirmDialog
        busy={deleting}
        cancelLabel="Cancel"
        confirmLabel="Delete all data"
        confirmPhrase="delete"
        description={
          <>
            {DELETE_ALL_WARNING}
            {lossWarning(unsent, "Delete")}
            {sync?.state?.on && ICLOUD_COPY_STAYS}
          </>
        }
        onConfirm={() => void handleDeleteAll()}
        onOpenChange={setDeleteOpen}
        open={deleteOpen}
        title="Delete all data on this device?"
        variant="destructive"
      />
    </SettingsView>
  );
}
