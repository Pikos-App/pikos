// Shared types for the import batch flow. Live here (not in WorkspaceContext)
// so feature → context is a one-way dependency.

import type { PagePriority, PageStatus } from "@pikos/core";

import type { ActiveViewId } from "@/shared/context/UIContext";

export interface ImportBatchItem {
  /** Chosen before any page is written, so a body can link to a page written after it. */
  id: string;
  title: string;
  subtitle: string | null;
  content: string;
  folderKey: string | null;
  /** The file the page came from, which it keeps. */
  importPath: string | null;
  status: PageStatus;
  priority: PagePriority;
  tags: string[];
  scheduledStart: string | null;
  scheduledEnd: string | null;
  createdAt: string | null;
  completedAt: string | null;
  updatedAt: string | null;
  sourceId: string | null;
  sourceParentId: string | null;
  reminderMinutes: number[];
  /** iCal RRULE string (no "RRULE:" prefix). When set with scheduledStart, creates a recurrence rule. */
  rrule: string | null;
}

interface ImportBatchFolder {
  key: string;
  name: string;
}

export interface ImportBatchInput {
  pages: ImportBatchItem[];
  folders: ImportBatchFolder[];
  source: string;
}

export interface ImportBatchResult {
  pageIds: string[];
  folderIds: string[];
}

/** Where what came in can be seen. */
export type ImportDestination =
  | { kind: "week" }
  | { kind: "view"; name: string; viewId: ActiveViewId };

export interface LastImportResult {
  destination: ImportDestination;
  pageIds: string[];
  /** Only the folders the import made, which undo takes away again. */
  folderIds: string[];
  pageCount: number;
  /** Every folder a page went into, made by the import or already there. */
  folderCount: number;
  hasInboxPages: boolean;
  source: string;
  importedAt: string;
}
