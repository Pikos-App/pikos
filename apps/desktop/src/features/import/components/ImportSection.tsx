import { AlertTriangle, ExternalLink, FileSpreadsheet, FolderOpen, Loader2 } from "lucide-react";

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
}

export function ImportSection({
  claimReturnFocus,
  parseCSVFile,
  parseMarkdownDir,
  reset,
  state,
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

  return (
    <>
      <ImportSupportNote />
      <div className="rounded-lg border border-border bg-card px-4">
        <div className="flex items-center justify-between gap-6 border-b border-border py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">Markdown</p>
            <p className="text-xs text-muted-foreground">
              Import .md files with YAML frontmatter. Folder structure is preserved.
            </p>
          </div>
          <button
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
            disabled={state.step !== "idle" && state.step !== "done" && state.step !== "error"}
            onClick={() => void handleMarkdownImport()}
            ref={(el) => {
              if (el && claimReturnFocus("markdown")) el.focus();
            }}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Select folder
          </button>
        </div>

        <div className="flex items-center justify-between gap-6 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">CSV</p>
            <p className="text-xs text-muted-foreground">
              Import tasks from a CSV export. Format is auto-detected from headers.
            </p>
          </div>
          <button
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-50"
            disabled={state.step !== "idle" && state.step !== "done" && state.step !== "error"}
            onClick={() => void handleCSVImport()}
            ref={(el) => {
              if (el && claimReturnFocus("csv")) el.focus();
            }}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Select file
          </button>
        </div>
      </div>

      <ImportStatusBar onReset={reset} state={state} />
    </>
  );
}

function ImportSupportNote() {
  return (
    <button
      className="mb-3 flex w-full items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground transition-colors hover:bg-muted/50"
      onClick={() => void getPlatform().openExternal("https://pikos.app/import")}
    >
      <span>Supported tools and how each import works</span>
      <ExternalLink className="h-3 w-3 shrink-0" />
    </button>
  );
}

function ImportStatusBar({ onReset, state }: { state: ImportState; onReset: () => void }) {
  const parsing = state.step === "parsing";
  const stillParsing = useStillGoing(parsing);

  if (parsing) {
    return (
      <div
        aria-live="polite"
        className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"
        role="status"
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {stillParsing ? "Still reading files. A large folder takes a while." : "Reading files…"}
      </div>
    );
  }

  if (state.step === "error") {
    return (
      <div
        aria-live="assertive"
        className="mt-2 flex items-center justify-between rounded-md border border-red-500/20 bg-red-500/5 px-3 py-2"
        role="alert"
      >
        <p className="text-sm text-red-700 dark:text-red-400">{state.message}</p>
        <button
          className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          onClick={onReset}
        >
          Dismiss
        </button>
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
    <div
      aria-live="polite"
      className="mb-3 rounded-md border border-yellow-500/20 bg-yellow-500/5 px-3 py-2"
      role="status"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-0.5 text-sm text-yellow-700 dark:text-yellow-400">
          {links > 0 && (
            <p className="flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {links === 1
                ? "1 [[link]] matched no page, or more than one, so it stayed as text"
                : `${links} [[links]] matched no page, or more than one, so they stayed as text`}
            </p>
          )}
          {count > 0 && (
            <p className="flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {count === 1
                ? "1 image wasn't in the folder, so it was left out"
                : `${count} images weren't in the folder, so they were left out`}
            </p>
          )}
        </div>
        <button
          className="rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          onClick={onDismiss}
        >
          Dismiss
        </button>
      </div>
      {count > 0 && (
        <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto">
          {state.missingImages.map((m, i) => (
            <li className="text-xs text-muted-foreground" key={i}>
              {m.page}: <span className="font-mono text-3xs">{m.image}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
