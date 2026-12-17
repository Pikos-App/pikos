import { formatTimeAgo } from "@pikos/core";

import { Button } from "@/components/ui/button";
import { useLeaveSettings } from "@/shared/hooks/useLeaveSettings";

import type { LastImportResult } from "../types";

interface LastImportNoteProps {
  onDismiss: () => void;
  onUndo: () => Promise<void>;
  result: LastImportResult;
}

function importedSentence({ folderCount, hasInboxPages, pageCount }: LastImportResult): string {
  const pages = `${pageCount} ${pageCount === 1 ? "page" : "pages"}`;
  const folders = `${folderCount} ${folderCount === 1 ? "folder" : "folders"}`;
  const places = [...(folderCount > 0 ? [folders] : []), ...(hasInboxPages ? ["Inbox"] : [])];

  return `Imported ${pages} into ${places.join(" and ")}`;
}

export function LastImportNote({ onDismiss, onUndo, result }: LastImportNoteProps) {
  const { toThisWeek, toView } = useLeaveSettings();
  const { destination } = result;

  return (
    <div
      className="mb-4 rounded-lg border border-green-500/20 bg-green-500/5 px-4 py-3"
      role="status"
    >
      <p className="text-sm text-green-700 dark:text-green-400">{importedSentence(result)}</p>
      <div className="mt-1 flex items-center gap-2">
        <p className="mr-auto text-2xs text-muted-foreground">
          via {result.source === "markdown" ? "Markdown" : "CSV"} ·{" "}
          {formatTimeAgo(result.importedAt)}
        </p>
        <button
          className="rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground"
          onClick={onDismiss}
        >
          Dismiss
        </button>
        <button
          className="rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          onClick={() => void onUndo()}
        >
          Undo import
        </button>
        {destination.kind === "week" ? (
          <Button onClick={toThisWeek} variant="primary">
            See your week
          </Button>
        ) : (
          <Button onClick={() => toView(destination.viewId)} variant="primary">
            <span className="max-w-40 truncate">Open {destination.name}</span>
          </Button>
        )}
      </div>
    </div>
  );
}
