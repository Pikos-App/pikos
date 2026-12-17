import { formatTimeAgo } from "@pikos/core";

import { Button } from "@/components/ui/button";
import { Notice } from "@/shared/components/Notice";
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
    <Notice
      actions={
        <>
          <Button className="mr-auto -ml-[10px]" onClick={onDismiss} variant="ghost">
            Dismiss
          </Button>
          <Button onClick={() => void onUndo()} variant="ghost">
            Undo import
          </Button>
          {destination.kind === "week" ? (
            <Button onClick={toThisWeek} variant="primary">
              See your week
            </Button>
          ) : (
            <Button onClick={() => toView(destination.viewId)} variant="primary">
              <span className="max-w-40 truncate">Open {destination.name}</span>
            </Button>
          )}
        </>
      }
      title={importedSentence(result)}
      tone="done"
    >
      via {result.source === "markdown" ? "Markdown" : "CSV"} · {formatTimeAgo(result.importedAt)}
    </Notice>
  );
}
