import {
  CircleAlert,
  CloudUpload,
  ExternalLink,
  FileSpreadsheet,
  FolderOpen,
  Loader2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Notice } from "@/shared/components/Notice";
import { SettingsCard, SettingsRow, SettingsRowStatus } from "@/shared/components/SettingsGroup";
import { useStillGoing } from "@/shared/hooks/useStillGoing";
import { getPlatform } from "@/shared/platform";

import type { ImportState } from "../hooks/useImport";

/** The two buttons that start an import. */
export type ImportButton = "markdown" | "csv";

interface ImportSectionProps {
  /** True once for the button whose import just ended or was backed out of, which then takes focus. */
  claimReturnFocus: (button: ImportButton) => boolean;
  state: ImportState;
  parseMarkdownDir: (dirPath: string) => Promise<void>;
  parseCSVFile: (content: string) => void;
  reset: () => void;
  /** Off until iCloud sync has caught up, with `waitingNote` saying so. */
  waiting?: boolean;
  waitingNote?: string | null;
  /** Said while sync is stuck, when an import can still start. */
  stuckNote?: string | null;
}

export function ImportSection({
  claimReturnFocus,
  parseCSVFile,
  parseMarkdownDir,
  reset,
  state,
  stuckNote = null,
  waiting = false,
  waitingNote = null,
}: ImportSectionProps) {
  async function handleMarkdownImport() {
    // Test-mode escape hatch: use a path injected by the e2e harness; readVaultFiles returns prebuilt content.
    const testPath =
      import.meta.env["VITE_TEST_MODE"] === "true"
        ? (window as unknown as { __PIKOS_TEST_VAULT__?: { path: string } }).__PIKOS_TEST_VAULT__
            ?.path
        : null;
    const selected =
      testPath ?? (await getPlatform().pickDirectory("Select a Markdown or Obsidian vault folder"));
    if (!selected) return;
    await parseMarkdownDir(selected);
  }

  async function handleCSVImport() {
    const testCsv =
      import.meta.env["VITE_TEST_MODE"] === "true"
        ? (window as unknown as { __PIKOS_TEST_CSV__?: string }).__PIKOS_TEST_CSV__
        : undefined;
    if (testCsv !== undefined) {
      parseCSVFile(testCsv);
      return;
    }
    const selected = await getPlatform().pickFile({
      extensions: ["csv"],
      filterName: "CSV",
      title: "Select CSV export file",
    });
    if (!selected) return;
    const content = await getPlatform().readTextFile(selected);
    parseCSVFile(content);
  }

  const isBusy = state.step !== "idle" && state.step !== "done" && state.step !== "error";
  const isOff = isBusy || waiting;
  const syncNote = waitingNote ?? stuckNote;

  return (
    <>
      <SettingsCard>
        <SettingsRow
          description="An Obsidian vault, or any folder of .md files. Its folders come with it."
          label="Markdown"
        >
          <Button
            disabled={isOff}
            onClick={() => void handleMarkdownImport()}
            ref={(el) => {
              if (el && claimReturnFocus("markdown")) el.focus();
            }}
            variant="raised"
          >
            <FolderOpen className="size-3.5 text-text-secondary" />
            Select folder…
          </Button>
        </SettingsRow>
        <SettingsRow
          description="A TickTick or Todoist export, or any CSV with one task per row."
          label="CSV"
        >
          <Button
            disabled={isOff}
            onClick={() => void handleCSVImport()}
            ref={(el) => {
              if (el && claimReturnFocus("csv")) el.focus();
            }}
            variant="raised"
          >
            <FileSpreadsheet className="size-3.5 text-text-secondary" />
            Select file…
          </Button>
        </SettingsRow>
        {syncNote && (
          <SettingsRowStatus icon={<CloudUpload className="size-3.5" />} tone="quiet">
            {syncNote}
          </SettingsRowStatus>
        )}
        <ImportStatusBar onReset={reset} state={state} />
      </SettingsCard>
    </>
  );
}

/** The import group's link out to what each source brings in, set in its description. */
export function ImportSupportLink() {
  return (
    <Button
      onClick={() => void getPlatform().openExternal("https://pikos.app/import")}
      variant="link"
    >
      Supported tools and how each import works
      <ExternalLink />
    </Button>
  );
}

function ImportStatusBar({ onReset, state }: { state: ImportState; onReset: () => void }) {
  const parsing = state.step === "parsing";
  const stillParsing = useStillGoing(parsing);

  if (parsing) {
    return (
      <div aria-live="polite">
        <SettingsRowStatus
          icon={<Loader2 className="size-3.5 animate-spin" />}
          role="status"
          tone="quiet"
        >
          {stillParsing ? "Still reading files. A large folder takes a while." : "Reading files…"}
        </SettingsRowStatus>
      </div>
    );
  }

  if (state.step === "error") {
    return (
      <div aria-live="assertive">
        <SettingsRowStatus icon={<CircleAlert className="size-3.5" />} role="alert">
          <p>{state.message}</p>
          <button
            className="mt-[4px] rounded-sm font-medium text-text-secondary focus-ring hover:text-foreground"
            onClick={onReset}
          >
            Dismiss
          </button>
        </SettingsRowStatus>
      </div>
    );
  }

  return null;
}

/** What an import couldn't bring in. Nothing when it brought everything. */
export function ImportShortfallNote({
  onDismiss,
  state,
}: {
  onDismiss: () => void;
  state: ImportState;
}) {
  if (state.step !== "done") return null;

  const count = state.missingImages.length;
  const links = state.unlinkedLinks;
  const hasShortfall = count > 0 || links > 0;
  if (!hasShortfall) return null;

  return (
    <div aria-live="polite">
      <Notice
        actions={
          <Button onClick={onDismiss} variant="ghost">
            Dismiss
          </Button>
        }
        title={
          <>
            {links > 0 && (
              <p>
                {links === 1
                  ? "1 [[link]] matched no page, or more than one, so it stayed as text"
                  : `${links} [[links]] matched no page, or more than one, so they stayed as text`}
              </p>
            )}
            {count > 0 && (
              <p>
                {count === 1
                  ? "1 image wasn’t in the folder, so it was left out"
                  : `${count} images weren’t in the folder, so they were left out`}
              </p>
            )}
          </>
        }
        tone="warning"
      >
        {count > 0 && (
          <ul className="mt-[2px] max-h-40 space-y-[2px] overflow-y-auto">
            {state.missingImages.map((m, i) => (
              <li key={i}>
                {m.page}: <code className="font-mono text-sm">{m.image}</code>
              </li>
            ))}
          </ul>
        )}
      </Notice>
    </div>
  );
}
