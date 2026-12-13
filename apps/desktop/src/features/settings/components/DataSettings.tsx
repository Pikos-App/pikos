import type { WorkspaceExportFormat } from "@pikos/core";
import { formatTimeAgo, storageErrorUserMessage, toStorageError } from "@pikos/core";
import { Download, Trash2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { TypedConfirmDialog } from "@/components/ui/typed-confirm-dialog";
import { ImportSection } from "@/features/import";
import type { ImportButton, ImportState, LastImportResult } from "@/features/import";
import { deleteAllData } from "@/lib/data/deleteAllData";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { usePages } from "@/shared/context/PagesContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { useStillGoing } from "@/shared/hooks/useStillGoing";
import { createLogger } from "@/shared/logger";
import { getPlatform } from "@/shared/platform";

import { useICloudSync } from "../hooks/useICloudSync";
import { RestoreSection } from "./RestoreSection";
import { SettingsSection } from "./SettingsSection";
import { UsageStats } from "./UsageStats";
import type { UsageStatsData } from "./UsageStats";

const log = createLogger("DataSettings");

/** Worded as the phone's, so the two apps warn the same way. */
const DELETE_ALL_WARNING =
  "Deletes every page, folder, tag, setting and calendar connection on this device for good, so back up first if you want a copy.";

/** Mounted only in a build with iCloud sync, since reading the state fails in one without it. */
function ICloudCopyStays() {
  const { state } = useICloudSync();
  if (!state?.on) return null;

  return " The copy in iCloud stays, and iCloud sync turns off on this device until you turn it on again.";
}

type ExportState =
  | { status: "idle" }
  | { status: "saving" }
  | { status: "done"; path: string }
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
    <div className="flex items-center justify-between gap-6 border-b border-border py-3 last:border-0">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {saving ? (
          <p className="mt-0.5 text-xs text-muted-foreground" role="status">
            {stillSaving
              ? "Still saving to Downloads. A large workspace takes a while."
              : "Saving to Downloads…"}
          </p>
        ) : done ? (
          <p className="mt-0.5 truncate text-xs text-muted-foreground">Saved to Downloads</p>
        ) : state.status === "error" ? (
          <p className="mt-0.5 text-xs text-destructive">{state.message}</p>
        ) : (
          <p className="text-xs text-muted-foreground">{description}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {done && (
          <button
            className="rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            onClick={() => void getPlatform().revealInDir(state.path)}
          >
            Show in Finder
          </button>
        )}
        <button
          aria-label={label}
          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
          disabled={disabled || saving}
          onClick={onExport}
        >
          <Download className="h-3.5 w-3.5" />
          Export
        </button>
      </div>
    </div>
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

export function DataSettings({
  claimImportReturnFocus,
  importState,
  lastImportResult,
  onClearImport,
  onUndoImport,
  parseCSVFile,
  parseMarkdownDir,
  resetImport,
  usageStats,
}: DataSettingsProps) {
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

  const hasSyncedCalendar = folders.some((f) => f.isExternalCalendar);

  async function handleDeleteAll() {
    if (deleting || !storage) return;
    setDeleting(true);
    setDeleteOpen(false);
    showNotice("Deleting all data…", 5000);
    // Brief pause so the toast renders before relaunch tears down the WebView.
    await new Promise((r) => setTimeout(r, 800));
    try {
      await deleteAllData(storage);
      // On success, deleteAllData calls relaunch — no further UI needed.
    } catch (e) {
      log.error("deleteAllData failed", e);
      showNotice("Couldn't delete data. Check disk permissions and try again.", 6000);
      setDeleting(false);
    }
  }

  async function runExport(
    setState: (next: ExportState) => void,
    verb: string,
    produce: () => Promise<string>
  ) {
    setState({ status: "saving" });
    try {
      setState({ path: await produce(), status: "done" });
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
    <div className="max-w-settings">
      <SettingsSection
        description={
          __PIKOS_ICLOUD_SYNC__
            ? "Your pages stay on this device unless you turn on iCloud sync."
            : "Your pages stay on this device."
        }
        title="Your workspace"
      >
        <UsageStats notificationsEnabled={notificationsEnabled} stats={usageStats} />
      </SettingsSection>

      <SettingsSection description="Bring your data from other apps into Pikos." title="Import">
        {lastImportResult && (
          <div className="mb-4 flex items-center justify-between rounded-lg border border-green-500/20 bg-green-500/5 px-4 py-3">
            <div>
              <p className="text-sm text-green-700 dark:text-green-400">
                Imported {lastImportResult.pageCount} page
                {lastImportResult.pageCount !== 1 ? "s" : ""}
                {lastImportResult.folderCount > 0 &&
                  ` into ${lastImportResult.folderCount} folder${lastImportResult.folderCount !== 1 ? "s" : ""}`}
              </p>
              <p className="mt-0.5 text-2xs text-muted-foreground">
                via {lastImportResult.source === "markdown" ? "Markdown" : "CSV"} ·{" "}
                {formatTimeAgo(lastImportResult.importedAt)}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                className="rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                onClick={() => void onUndoImport()}
              >
                Undo import
              </button>
              <button
                className="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
                onClick={onClearImport}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}
        <ImportSection
          claimReturnFocus={claimImportReturnFocus}
          parseCSVFile={parseCSVFile}
          parseMarkdownDir={parseMarkdownDir}
          reset={resetImport}
          state={importState}
        />
      </SettingsSection>

      {/* Renders nothing until there is a backup to put back. */}
      <RestoreSection storage={storage} />

      <SettingsSection description="Download your data in different formats." title="Export">
        <div className="rounded-lg border border-border bg-card px-4">
          <ExportRow
            description="Your whole workspace as one SQLite file. Best for restoring data."
            disabled={!workspace}
            label="Back up"
            onExport={() =>
              void runExport(setSqliteExport, "exporting your SQLite backup", () => {
                if (!storage) throw new Error("Workspace not ready");
                return storage.backupDatabase();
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
            <div className="flex items-center justify-between gap-6 py-3">
              <div className="min-w-0">
                <label className="text-sm font-medium" htmlFor="export-include-synced">
                  Include synced calendar events
                </label>
                <p className="text-xs text-muted-foreground">
                  Adds events Pikos reads in from your connected calendars to the Markdown, CSV and
                  Calendar exports. Ones you've completed or edited are always included.
                </p>
              </div>
              <Switch
                checked={includeSynced}
                id="export-include-synced"
                onCheckedChange={setIncludeSynced}
              />
            </div>
          )}
        </div>
      </SettingsSection>

      {/* Lives here, not General: it sits next to Export (back up before you wipe). Inline because it owns local
          dialog and in-flight state. */}
      <section className="mt-12 border-t border-destructive/30 pt-6">
        <h2 className="mb-4 text-base font-semibold text-destructive">Danger zone</h2>
        <div className="rounded-lg border border-destructive/30 bg-card p-4">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">Delete all data</p>
              <p className="mt-1 text-xs text-muted-foreground">{DELETE_ALL_WARNING}</p>
            </div>
            <Button
              disabled={deleting}
              onClick={() => setDeleteOpen(true)}
              size="sm"
              variant="destructive"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </Button>
          </div>
        </div>
      </section>

      <TypedConfirmDialog
        busy={deleting}
        cancelLabel="Cancel"
        confirmLabel="Delete all data"
        confirmPhrase="delete"
        description={
          <>
            {DELETE_ALL_WARNING}
            {__PIKOS_ICLOUD_SYNC__ && <ICloudCopyStays />}
          </>
        }
        onConfirm={() => void handleDeleteAll()}
        onOpenChange={setDeleteOpen}
        open={deleteOpen}
        title="Delete everything on this device?"
        variant="destructive"
      />
    </div>
  );
}
