import type { ExportedFile, PageSummary } from "@pikos/core";
import { storageErrorUserMessage, toStorageError } from "@pikos/core";

import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { createLogger } from "@/shared/logger";
import { getPlatform } from "@/shared/platform";

const log = createLogger("exportPage");

/** Writes one page to Downloads as Markdown and shows it in Finder, where it can be dragged
 *  into a chat or a mail. */
export function useExportPage() {
  const { storage } = useWorkspace();
  const { showNotice } = useUndoDelete();

  async function exportPage(page: Pick<PageSummary, "id">): Promise<void> {
    if (!storage) return;

    let exported: ExportedFile;
    try {
      exported = await storage.exportPageMarkdown(page.id);
    } catch (e: unknown) {
      log.error(`exporting page ${page.id} failed`, e);
      showNotice(storageErrorUserMessage(toStorageError(e), "exporting the page"), 6000);
      return;
    }

    if (exported.shortfall) showNotice(`Exported to Downloads. ${exported.shortfall}`, 12000);

    try {
      await getPlatform().revealInDir(exported.path);
    } catch (e: unknown) {
      // The opener's error quotes the exported file's path, which is the page's title: kind only.
      log.warn("revealInDir failed after a page export", toStorageError(e));
      if (!exported.shortfall) showNotice("Exported to Downloads");
    }
  }

  return { exportPage };
}
