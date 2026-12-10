import { isOpen } from "@pikos/core";
import { Loader2, X } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import type { ImportButton } from "@/features/import";
import { CSVColumnMappingPage, ImportPreviewModal, useImport } from "@/features/import";
import { cn } from "@/lib/utils";
import { TooltipIconButton } from "@/shared/components/TooltipIconButton";
import { IS_MACOS } from "@/shared/constants/platform";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { useImportBatch } from "@/shared/context/ImportContext";
import { useUI } from "@/shared/context/UIContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { useIsFullscreen } from "@/shared/hooks/useIsFullscreen";
import { TITLE_BAR_ROW, useWindowButtonsOverlay } from "@/shared/hooks/useWindowButtonsOverlay";
import { createLogger } from "@/shared/logger";

import { CalendarSyncSettings } from "./CalendarSyncSettings";
import { CalendarViewSettings } from "./CalendarViewSettings";
import { DataSettings } from "./DataSettings";
import { GeneralSettings } from "./GeneralSettings";
import { ICloudSyncSettings } from "./ICloudSyncSettings";
import { NotificationSettings } from "./NotificationSettings";
import { SettingsNav } from "./SettingsNav";
import { ShortcutsSettings } from "./ShortcutsSettings";
import type { UsageStatsData } from "./UsageStats";

const log = createLogger("SettingsPage");

const DeveloperSettings = import.meta.env.DEV
  ? lazy(() => import("./DeveloperSettings").then((m) => ({ default: m.DeveloperSettings })))
  : null;

export function SettingsPage() {
  const {
    activePageId,
    setActivePage,
    setActiveViewId,
    setSettingsOpen,
    setSettingsSection,
    settingsOpen,
    settingsSection: section,
  } = useUI();
  const { storage } = useWorkspace();
  const { weekStart } = useAppSettings();
  const { clearLastImport, lastImportResult, undoLastImport } = useImportBatch();

  // Undo deletes the imported pages; if one is open in the editor, deselect it
  // so the editor doesn't keep pointing at a now-deleted page.
  async function handleUndoImport() {
    const importedIds = lastImportResult?.pageIds ?? [];
    if (activePageId && importedIds.includes(activePageId)) setActivePage(null);
    await undoLastImport();
  }
  const isFullscreen = useIsFullscreen();
  const windowButtonsOverlay = useWindowButtonsOverlay();
  const [usageStats, setUsageStats] = useState<UsageStatsData | null>(null);
  const {
    applyCSVMapping,
    executeImport,
    parseCSVFile,
    parseMarkdownDir,
    reset,
    state: importState,
  } = useImport();
  /** The Data panel unmounts while an import is on screen, so backing out of one hands focus to
   *  the button that started it as the panel comes back, rather than dropping it on the page. */
  const cancelledImportFrom = useRef<ImportButton | null>(null);

  function cancelImport() {
    const isMarkdown = importState.step === "preview" && importState.plan.source === "markdown";
    cancelledImportFrom.current = isMarkdown ? "markdown" : "csv";
    reset();
  }

  function claimImportReturnFocus(button: ImportButton) {
    const isClaimed = cancelledImportFrom.current === button;
    if (isClaimed) cancelledImportFrom.current = null;

    return isClaimed;
  }

  // Refetch on every open, not once per session: this panel stays mounted while
  // closed, so keying on `storage` alone pinned every figure to app launch.
  // Fetching on open still lands before the Data tab can be clicked.
  useEffect(() => {
    if (!storage || !settingsOpen) return;
    storage
      .getUsageStats(weekStart)
      .then(setUsageStats)
      .catch((e: unknown) => {
        // The figures are left out; nothing else on the Data tab depends on them.
        log.warn("reading usage stats failed", e);
      });
  }, [storage, settingsOpen, weekStart]);

  useEffect(() => {
    if (!settingsOpen) return;
    function onKey(e: KeyboardEvent) {
      // A dialog or menu open over Settings has already closed itself on this Escape.
      const isClosingLayerAbove = e.defaultPrevented;
      if (e.key === "Escape" && !isClosingLayerAbove) {
        if (importState.step === "mapping" || importState.step === "preview") {
          cancelImport();
        } else {
          setSettingsOpen(false);
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [settingsOpen, setSettingsOpen, importState, reset]);

  if (!settingsOpen) return null;

  const showingMapping = importState.step === "mapping";
  const showingPreview = importState.step === "preview";
  const showingProgress = importState.step === "importing";
  const isImportOnScreen = showingMapping || showingPreview || showingProgress;

  return (
    <div
      aria-label="Settings"
      className="fixed inset-x-0 bottom-0 z-50 flex bg-background text-foreground"
      data-modal-surface
      role="region"
      // Below Windows' and Linux's 30px title bar; the Mac has none, its panes' headers are it.
      style={{ top: isFullscreen || IS_MACOS ? 0 : 30 }}
    >
      <SettingsNav active={section} isLocked={isImportOnScreen} onNavigate={setSettingsSection} />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* The title bar over the content, level with the nav's top row: on the Mac it drags the
            window. Close sits at its end, where a pane's own actions sit. */}
        <div
          className={cn(TITLE_BAR_ROW, "flex shrink-0 items-center justify-end px-3")}
          data-tauri-drag-region={windowButtonsOverlay || undefined}
        >
          <TooltipIconButton
            icon={<X size={15} />}
            label="Close settings"
            onClick={() => setSettingsOpen(false)}
            shortcut="Escape"
          />
        </div>
        {showingMapping ? (
          <CSVColumnMappingPage
            headers={importState.headers}
            initialConfig={importState.initialConfig}
            onCancel={cancelImport}
            onConfirm={applyCSVMapping}
            rows={importState.rows}
          />
        ) : showingPreview ? (
          <ImportPreviewModal
            onCancel={cancelImport}
            onConfirm={(skipCompleted) => {
              const plan = skipCompleted
                ? {
                    ...importState.plan,
                    pages: importState.plan.pages.filter(isOpen),
                  }
                : importState.plan;
              void executeImport(plan).then((shortfall) => {
                const staysToListShortfall =
                  shortfall === null ||
                  shortfall.missingImages.length > 0 ||
                  shortfall.unlinkedLinks > 0;
                if (staysToListShortfall) return;

                reset();
                setActiveViewId("inbox");
                setSettingsOpen(false);
              });
            }}
            plan={importState.plan}
          />
        ) : showingProgress ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            <p className="text-sm text-muted-foreground">Importing…</p>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-8 pt-3 pb-8">
            {section === "general" && <GeneralSettings />}
            {section === "calendar" && <CalendarViewSettings />}
            {section === "notifications" && <NotificationSettings />}
            {section === "calendar-sync" && <CalendarSyncSettings />}
            {__PIKOS_ICLOUD_SYNC__ && section === "icloud" && <ICloudSyncSettings />}
            {section === "data" && (
              <DataSettings
                claimImportReturnFocus={claimImportReturnFocus}
                importState={importState}
                lastImportResult={lastImportResult}
                onClearImport={clearLastImport}
                onUndoImport={handleUndoImport}
                parseCSVFile={parseCSVFile}
                parseMarkdownDir={parseMarkdownDir}
                resetImport={reset}
                usageStats={usageStats}
              />
            )}
            {section === "shortcuts" && <ShortcutsSettings />}
            {section === "developer" && DeveloperSettings && (
              <Suspense>
                <DeveloperSettings />
              </Suspense>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
