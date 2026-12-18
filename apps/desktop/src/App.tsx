import { type CalendarViewMode, DEFAULT_CALENDAR_DENSITY, toStorageError } from "@pikos/core";
import { lazy, Suspense, useEffect, useRef } from "react";

import { TooltipProvider } from "@/components/ui/tooltip";
import { RecurringGapDialog } from "@/features/calendar/components/RecurringGapDialog";
import { type PageMenuId, runPageMenuCommand } from "@/features/editor";
import { ThreePanelLayout } from "@/features/layout";
import { QuickAddDialog, UNDO_TOAST_DURATION_MS } from "@/features/pages";
import { SearchPalette } from "@/features/search";
import { RestoreSection, SettingsPage } from "@/features/settings";
import { PaneErrorFallback } from "@/shared/components/PaneErrorFallback";
import { Toast } from "@/shared/components/Toast";
import { UpdateDialog } from "@/shared/components/UpdateDialog";
import { AppSettingsProvider } from "@/shared/context/AppSettingsContext";
import { CalendarDnDProvider } from "@/shared/context/CalendarDnDContext";
import {
  CalendarSettingsProvider,
  DEFAULT_CALENDAR_TEXT_SIZE,
  useCalendarSettings,
} from "@/shared/context/CalendarSettingsContext";
import {
  DEFAULT_EDITOR_FONT_SIZE,
  EditorSettingsProvider,
  useEditorSettings,
} from "@/shared/context/EditorSettingsContext";
import { ImportProvider } from "@/shared/context/ImportContext";
import {
  DEFAULT_INTERFACE_TEXT_SCALE,
  useInterfaceSettings,
} from "@/shared/context/InterfaceSettingsContext";
import { InterfaceSettingsProvider } from "@/shared/context/InterfaceSettingsContext";
import { PagesProvider, usePages } from "@/shared/context/PagesContext";
import { RecurringGapDialogProvider } from "@/shared/context/RecurringGapDialogContext";
import { SelectionProvider } from "@/shared/context/SelectionContext";
import { SeriesMoveProvider } from "@/shared/context/SeriesMoveContext";
import { ThemeProvider } from "@/shared/context/ThemeContext";
import { UIProvider, useUI } from "@/shared/context/UIContext";
import { UndoDeleteProvider, useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { UpdateProvider, useUpdate } from "@/shared/context/UpdateContext";
import { WorkspaceProvider } from "@/shared/context/WorkspaceContext";
import { useWorkspace, useWorkspaceInternal } from "@/shared/context/WorkspaceContext";
import { useDeepLinkRouter } from "@/shared/deep-link/useDeepLinkRouter";
import { ErrorBoundary } from "@/shared/ErrorBoundary";
import { useExternalChangeReload } from "@/shared/hooks/useExternalChangeReload";
import { useSyncAppliedReload } from "@/shared/hooks/useSyncAppliedReload";
import { Keyboard } from "@/shared/keyboard/registry";
import { useKeyboardListener, useKeyboardShortcut } from "@/shared/keyboard/useKeyboard";
import { isScreenMenuId, runScreenMenu, type ScreenMenuId } from "@/shared/menu/screenMenu";
import { getPlatform } from "@/shared/platform";

function useTrackPageOpened() {
  const { activePageId } = useUI();
  const { recordPageOpened } = usePages();
  const prevIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (activePageId && activePageId !== prevIdRef.current) {
      prevIdRef.current = activePageId;
      recordPageOpened(activePageId);
    }
    if (!activePageId) prevIdRef.current = null;
  }, [activePageId]);
}

/** Native menu event IDs, which Rust calls via `webview.eval('__onMenuEvent("<id>")')`. Keep this
 *  union and the Rust dispatch list in sync on every menu addition. */
type MenuEventId =
  | "new_page"
  | "close_page"
  | "settings"
  | "toggle_calendar"
  | keyof typeof CALENDAR_VIEW_MENU_ITEMS
  | "check_updates"
  | "keyboard_shortcuts"
  | "go_back"
  | "go_forward"
  | "calendar_density_up"
  | "calendar_density_down"
  | "calendar_density_reset"
  | "import"
  | keyof typeof COMMAND_MENU_ITEMS
  | ScreenMenuId
  | PageMenuId;

/** View's calendar spans, which show the calendar as well as switching it, so they work from the
 *  editor too, where the calendar's own keys don't. */
const CALENDAR_VIEW_MENU_ITEMS = {
  calendar_day_view: "day",
  calendar_month_view: "month",
  calendar_week_view: "time",
} as const satisfies Record<string, CalendarViewMode>;

function isCalendarViewMenuItem(id: MenuEventId): id is keyof typeof CALENDAR_VIEW_MENU_ITEMS {
  return id in CALENDAR_VIEW_MENU_ITEMS;
}

/** Menu items that stand for a command a screen binds to a key, by that command's label. */
export const COMMAND_MENU_ITEMS = {
  delete_page: "Delete page",
  export_page: "Export page as Markdown",
  go_to_today: "Jump to today",
  run_command: "Run a command",
  search: "Search pages",
  text_actual_size: "Reset text size",
  text_bigger: "Increase text size",
  text_smaller: "Decrease text size",
};

function isCommandMenuItem(id: MenuEventId): id is keyof typeof COMMAND_MENU_ITEMS {
  return id in COMMAND_MENU_ITEMS;
}

declare global {
  interface Window {
    __onMenuEvent?: (id: MenuEventId) => void;
  }
}

export function useMenuEvents() {
  const ui = useUI();
  const updater = useUpdate();
  const { setRightPanel } = ui;
  const stateRef = useRef({ rightPanel: ui.rightPanel });
  const updaterRef = useRef(updater);
  const calendar = useCalendarSettings();
  const calendarRef = useRef(calendar);

  useEffect(() => {
    stateRef.current = { rightPanel: ui.rightPanel };
    updaterRef.current = updater;
    calendarRef.current = calendar;
  });

  useEffect(() => {
    window.__onMenuEvent = (id) => {
      switch (id) {
        case "new_page":
          ui.setOpenDialog("quick-add");
          break;
        case "close_page":
          ui.setActivePage(null);
          break;
        case "settings":
          ui.setSettingsOpen(true);
          break;
        case "toggle_calendar": {
          const current = stateRef.current.rightPanel;
          setRightPanel(current === "calendar" ? "editor" : "calendar");
          break;
        }
        case "check_updates":
          updaterRef.current.checkForUpdates();
          break;
        case "keyboard_shortcuts":
          ui.setSettingsSection("shortcuts");
          ui.setSettingsOpen(true);
          break;
        case "import":
          ui.setSettingsSection("data");
          ui.setSettingsOpen(true);
          break;
        case "go_back":
          void ui.stepHistory(-1);
          break;
        case "go_forward":
          void ui.stepHistory(1);
          break;
        case "calendar_density_up":
          calendarRef.current.stepDensity(1);
          break;
        case "calendar_density_down":
          calendarRef.current.stepDensity(-1);
          break;
        case "calendar_density_reset":
          calendarRef.current.setDensity(DEFAULT_CALENDAR_DENSITY);
          break;
        default:
          if (isCalendarViewMenuItem(id)) {
            calendarRef.current.setViewMode(CALENDAR_VIEW_MENU_ITEMS[id]);
            setRightPanel("calendar");
          } else if (isCommandMenuItem(id)) Keyboard.runCommand(COMMAND_MENU_ITEMS[id]);
          else if (isScreenMenuId(id)) runScreenMenu(id);
          else runPageMenuCommand(id);
      }
    };
    return () => {
      delete window.__onMenuEvent;
    };
  }, [setRightPanel]);
}

/** The mouse's back and forward buttons, by the number the web view gives them. On the Mac the
 *  native layer catches them first (src-tauri/src/side_buttons.rs), so this serves the others. */
const HISTORY_BUTTONS: Partial<Record<number, -1 | 1>> = { 3: -1, 4: 1 };

function useMouseHistoryButtons() {
  const { stepHistory } = useUI();
  const stepRef = useRef(stepHistory);

  useEffect(() => {
    stepRef.current = stepHistory;
  });

  useEffect(() => {
    function onMouseUp(event: MouseEvent) {
      const direction = HISTORY_BUTTONS[event.button];
      if (direction === undefined) return;

      event.preventDefault();
      void stepRef.current(direction);
    }

    window.addEventListener("mouseup", onMouseUp);
    return () => window.removeEventListener("mouseup", onMouseUp);
  }, []);
}

export function useGlobalShortcuts() {
  const {
    rightPanel,
    setActivePage,
    setActiveViewId,
    setSettingsOpen,
    setSettingsSection,
    settingsOpen,
    stepHistory,
  } = useUI();
  const { folders } = usePages();
  const { setFontSize, stepFontSize } = useEditorSettings();
  const { setTextScale: setInterfaceScale, stepTextScale: stepInterfaceScale } =
    useInterfaceSettings();
  const {
    setDensity: setCalendarDensity,
    setTextSize: setCalendarSize,
    stepDensity: stepCalendarDensity,
    stepTextSize: stepCalendarSize,
  } = useCalendarSettings();

  // The size keys act on the panel in front of you. Settings is a full-window overlay, so while it
  // is open the keys size the interface, which is what keeps the fix for "I cannot read this" from
  // being reachable only by reading.
  const sizeTarget = () => (settingsOpen ? "interface" : rightPanel);
  const stepVisible = (direction: 1 | -1) => {
    if (sizeTarget() === "interface") return stepInterfaceScale(direction);
    if (sizeTarget() === "calendar") return stepCalendarSize(direction);
    return stepFontSize(direction);
  };
  const resetVisible = () => {
    if (sizeTarget() === "interface") return setInterfaceScale(DEFAULT_INTERFACE_TEXT_SCALE);
    if (sizeTarget() === "calendar") return setCalendarSize(DEFAULT_CALENDAR_TEXT_SIZE);
    return setFontSize(DEFAULT_EDITOR_FONT_SIZE);
  };

  useKeyboardShortcut("Mod+,", () => setSettingsOpen(!settingsOpen), {
    allowInInputs: true,
    group: "Panels and app",
    label: "Settings",
  });
  useKeyboardShortcut("Mod+W", () => setActivePage(null), {
    allowInInputs: true,
    group: "Pages",
    label: "Close page",
  });
  useKeyboardShortcut("Mod+[", () => void stepHistory(-1), {
    allowInInputs: true,
    group: "Navigation",
    label: "Back to the previous page",
  });
  useKeyboardShortcut("Mod+]", () => void stepHistory(1), {
    allowInInputs: true,
    group: "Navigation",
    label: "Forward to the next page",
  });
  // Cmd+/ because macOS reserves Cmd+? for the Help menu's search field.
  useKeyboardShortcut(
    "Mod+/",
    () => {
      setSettingsSection("shortcuts");
      setSettingsOpen(true);
    },
    { allowInInputs: true, group: "Panels and app", label: "Keyboard shortcuts" }
  );

  // Allowed in inputs because the surface being sized is often one itself.
  useKeyboardShortcut("Mod+=", () => stepVisible(1), {
    allowInInputs: true,
    group: "View",
    label: "Increase text size",
  });
  // Same gesture on layouts where "+" needs Shift and on those where it doesn't.
  // Unlabelled so the shortcuts page and the palette list one row, not three.
  useKeyboardShortcut("Mod+Shift+Plus", () => stepVisible(1), { allowInInputs: true });
  useKeyboardShortcut("Mod+Plus", () => stepVisible(1), { allowInInputs: true });
  useKeyboardShortcut("Mod+-", () => stepVisible(-1), {
    allowInInputs: true,
    group: "View",
    label: "Decrease text size",
  });
  useKeyboardShortcut("Mod+0", resetVisible, {
    allowInInputs: true,
    group: "View",
    label: "Reset text size",
  });
  useKeyboardShortcut("Mod+Alt+=", () => stepCalendarDensity(1), {
    allowInInputs: true,
    group: "View",
    label: "Taller calendar hours",
  });
  useKeyboardShortcut("Mod+Alt+-", () => stepCalendarDensity(-1), {
    allowInInputs: true,
    group: "View",
    label: "Shorter calendar hours",
  });
  useKeyboardShortcut("Mod+Alt+0", () => setCalendarDensity(DEFAULT_CALENDAR_DENSITY), {
    allowInInputs: true,
    group: "View",
    label: "Reset calendar hours",
  });

  // Use the Keyboard registry directly to register all 9 bindings in one effect,
  // avoiding calling useKeyboardShortcut in a loop (violates rules of hooks).
  const foldersRef = useRef(folders);
  const setViewRef = useRef(setActiveViewId);
  foldersRef.current = folders;
  setViewRef.current = setActiveViewId;

  useEffect(() => {
    const ids: string[] = [];
    for (let i = 1; i <= 9; i++) {
      const id = `global-folder-${i}`;
      ids.push(id);
      Keyboard.register({
        allowInInputs: true,
        combo: `Mod+${i}`,
        handler: () => {
          const folder = foldersRef.current[i - 1];
          if (folder) setViewRef.current(folder.id);
        },
        id,
        // Unlabelled on purpose: a label would put nine near-identical rows in
        // both the shortcuts page and the command palette. Documented once, as
        // a family, in ShortcutsSettings.
        scope: "global",
      });
    }
    return () => ids.forEach((id) => Keyboard.unregister(id));
  }, []);
}

/** Puts the interface text scale on the document root rather than on a wrapper: dialogs,
 *  dropdowns and tooltips portal to `body`, so a subtree style would leave every menu unscaled. */
function useInterfaceTextScale() {
  const { textScale } = useInterfaceSettings();
  useEffect(() => {
    document.documentElement.style.setProperty("--ui-text-scale", String(textScale));
  }, [textScale]);
}

const BenchRunner = __PIKOS_BENCH__ ? lazy(() => import("@/bench/BenchRunner")) : null;

function AppShell() {
  useKeyboardListener();
  useTrackPageOpened();
  useGlobalShortcuts();
  useMenuEvents();
  useMouseHistoryButtons();
  useDeepLinkRouter();
  useExternalChangeReload();
  useSyncAppliedReload();
  // Mark first usable render — workspace loaded, shell mounted, layout about to paint.
  // Perf tests measure boot time to this mark instead of domInteractive (which fires
  // before React mounts).
  useEffect(() => {
    performance.mark("pikos:ready");
  }, []);
  useInterfaceTextScale();
  const updater = useUpdate();
  const { handleToastDismiss, toastItems } = useUndoDelete();

  // Per-surface ErrorBoundary so a render error in one dialog or page can't black-screen the
  // shell, with a compact inline fallback (PaneErrorFallback). The app-level boundary in <App>
  // is the last resort.
  return (
    <>
      <ThreePanelLayout />
      <ErrorBoundary
        fallback={({ error, reset }) => (
          <PaneErrorFallback error={error} label="Settings" onReset={reset} />
        )}
      >
        <SettingsPage />
      </ErrorBoundary>
      <ErrorBoundary
        fallback={({ error, reset }) => (
          <PaneErrorFallback error={error} label="Quick Add" onReset={reset} />
        )}
      >
        <QuickAddDialog />
      </ErrorBoundary>
      <ErrorBoundary
        fallback={({ error, reset }) => (
          <PaneErrorFallback error={error} label="Search" onReset={reset} />
        )}
      >
        <SearchPalette />
      </ErrorBoundary>
      <Toast duration={UNDO_TOAST_DURATION_MS} items={toastItems} onDismiss={handleToastDismiss} />
      {BenchRunner && (
        <Suspense fallback={null}>
          <BenchRunner />
        </Suspense>
      )}
      <UpdateDialog updater={updater} />
    </>
  );
}

function WorkspaceLoadError({ error }: { error: unknown }) {
  const { adapter } = useWorkspaceInternal();
  const storageError = toStorageError(error);
  // A damaged file and a failed open read the same from here, and the answers
  // are opposite: relaunching fixes a locked or missing path and does nothing at
  // all for corruption, which needs a backup put back.
  const damaged = storageError.kind === "Corrupt";
  const tooNew = storageError.kind === "TooNew";

  return (
    <div className="flex h-screen items-center justify-center bg-background px-6 text-foreground">
      <div className="w-full max-w-md">
        <p className="text-lg font-medium">
          {damaged
            ? "Your workspace file is damaged"
            : tooNew
              ? "This workspace needs a newer Pikos"
              : "Couldn't open your workspace"}
        </p>
        {tooNew ? (
          <p className="mt-1 text-sm text-muted-foreground">
            A newer version of Pikos or the Pikos CLI has updated it. Your pages are fine. Update
            this copy of Pikos to open them.
          </p>
        ) : damaged ? (
          <>
            <p className="mt-1 text-sm text-muted-foreground">
              Pikos keeps a snapshot before anything that rewrites your workspace. Putting one back
              is the way out of this, and it takes a moment.
            </p>
            <button
              className="mt-4 inline-flex items-center rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium transition-colors hover:bg-accent"
              onClick={() => void getPlatform().openBackupsDir()}
            >
              Show me the backups
            </button>
            <div className="mt-6">
              <RestoreSection storage={adapter} />
            </div>
          </>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">
            Quit and relaunch the app. If this keeps happening, file a bug. It is usually a path or
            permission problem on disk.
          </p>
        )}
        <pre className="mt-4 max-h-48 overflow-auto rounded-md border border-border bg-card px-3 py-2 font-mono text-2xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
          {storageError.message}
        </pre>
      </div>
    </div>
  );
}

function WorkspaceGate() {
  const { isLoading, loadError, workspace } = useWorkspace();

  if (loadError !== null) {
    return <WorkspaceLoadError error={loadError} />;
  }
  if (isLoading || !workspace) {
    return null;
  }

  return <AppShell />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <AppSettingsProvider>
          <WorkspaceProvider>
            <PagesProvider>
              <ImportProvider>
                <UpdateProvider>
                  <UIProvider>
                    <SelectionProvider>
                      <CalendarDnDProvider>
                        <EditorSettingsProvider>
                          <CalendarSettingsProvider>
                            <InterfaceSettingsProvider>
                              <UndoDeleteProvider>
                                <RecurringGapDialogProvider>
                                  <SeriesMoveProvider>
                                    <TooltipProvider delayDuration={400}>
                                      <WorkspaceGate />
                                      <ErrorBoundary
                                        fallback={({ error, reset }) => (
                                          <PaneErrorFallback
                                            error={error}
                                            label="Recurring page dialog"
                                            onReset={reset}
                                          />
                                        )}
                                      >
                                        <RecurringGapDialog />
                                      </ErrorBoundary>
                                    </TooltipProvider>
                                  </SeriesMoveProvider>
                                </RecurringGapDialogProvider>
                              </UndoDeleteProvider>
                            </InterfaceSettingsProvider>
                          </CalendarSettingsProvider>
                        </EditorSettingsProvider>
                      </CalendarDnDProvider>
                    </SelectionProvider>
                  </UIProvider>
                </UpdateProvider>
              </ImportProvider>
            </PagesProvider>
          </WorkspaceProvider>
        </AppSettingsProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
