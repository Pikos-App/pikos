import type { Folder, PagePriority, SearchResponse, StorageAdapter } from "@pikos/core";
import { formatPageDate, PRIORITY_LABELS, viewerStart } from "@pikos/core";
import type { Editor } from "@tiptap/react";
import { useEffect } from "react";

import { usePages } from "@/shared/context/PagesContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";

import type { FindLinkTargets, LinkTarget } from "../components/PageLinkPicker";

const PICKER_LIMIT = 8;

interface TargetMeta {
  folderId?: string | null;
  start: string | null;
  priority: PagePriority;
  tags: string[];
}

/** A match's second line: its folder, date, priority and tags, leaving out whatever isn't set. */
export function linkTargetDetail(meta: TargetMeta, folders: Folder[], now: Date): string {
  const parts: string[] = [];
  const folder = folders.find((f) => f.id === meta.folderId);
  const hasPriority = meta.priority !== 0;

  if (folder) parts.push(folder.name);
  if (meta.start) parts.push(formatPageDate(meta.start, now).label);
  if (hasPriority) parts.push(PRIORITY_LABELS[meta.priority]);
  if (meta.tags.length > 0) parts.push(meta.tags.map((t) => `#${t}`).join(" "));

  return parts.join(" · ");
}

/** Recent pages before anything is typed, then the pages whose titles match. The open page is
 *  never offered as its own link. */
export function linkTargetFinder(
  storage: Pick<StorageAdapter, "listRecentPages">,
  searchPages: (query: string, includeCompleted?: boolean) => Promise<SearchResponse>,
  folders: Folder[],
  pageId: string | null
): FindLinkTargets {
  return async (query) => {
    const now = new Date();

    if (!query) {
      const recent = await storage.listRecentPages(pageId, PICKER_LIMIT);
      return recent.map(
        (page): LinkTarget => ({
          detail: linkTargetDetail({ ...page, start: viewerStart(page) }, folders, now),
          id: page.id,
          title: page.title,
        })
      );
    }

    const { results } = await searchPages(query, true);
    return results
      .filter((r) => r.id !== pageId && (r.matchSource === "title" || r.matchSource === "both"))
      .slice(0, PICKER_LIMIT)
      .map((r) => ({
        detail: linkTargetDetail({ ...r, start: r.scheduledDate ?? null }, folders, now),
        id: r.id,
        title: r.title,
      }));
  };
}

export function usePageLinkTargets(editor: Editor | null, pageId: string | null): void {
  const { folders, searchPages } = usePages();
  const { storage } = useWorkspace();

  useEffect(() => {
    if (!editor || editor.isDestroyed || !storage) return;

    editor.commands.setLinkTargetFinder(linkTargetFinder(storage, searchPages, folders, pageId));
  }, [editor, folders, pageId, searchPages, storage]);
}
