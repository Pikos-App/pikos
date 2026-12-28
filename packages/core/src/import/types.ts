// Parsers produce an ImportPlan which the UI previews before committing to the DB.

import type { PagePriority, PageStatus } from "../types";
import type { TitledPage } from "./links";

/** An image reference in a markdown body. */
export interface ImageRef {
  /** The full regex match (e.g. "![[photo.png]]" or "![alt](path/to/img.png)"). */
  fullMatch: string;
  /** Path as written in the source file. Where it points is {@link imageRefCandidates}'s call. */
  sourcePath: string;
  /** The folder of the file the reference is written in, from the vault root; "" at the top. */
  fromDir: string;
  /** "wiki" for ![[...]] or "standard" for ![alt](...). */
  syntax: "wiki" | "standard";
  /** Alt text (filename for wiki, explicit alt for standard). */
  altText: string;
  /**
   * True for an extensionless wiki-embed, which may be an image or a note transclusion.
   * It is tried during resolution and left as-is if that fails.
   */
  speculative?: boolean;
}

export interface ImportPage {
  /** Original filename or CSV title. */
  title: string;
  subtitle: string | null;
  /** Markdown body (pre-Tiptap conversion) or plain text content. */
  body: string;
  /** Folder key — matches an ImportFolder.key in the same plan. Null = inbox. */
  folderKey: string | null;
  status: PageStatus;
  priority: PagePriority;
  tags: string[];
  /** 'YYYY-MM-DD' for all-day or 'YYYY-MM-DDTHH:MM:SS' for timed events. */
  scheduledStart: string | null;
  /** Same shape as the start; for an all-day span, its last day. Null for a single day. */
  scheduledEnd: string | null;
  /** ISO datetime string for createdAt override, if any. */
  createdAt: string | null;
  /** ISO datetime string for completedAt, if status is done or skipped. */
  completedAt: string | null;
  updatedAt: string | null;
  /** Raw wikilink targets (e.g. "My Page") — resolved to IDs post-import. */
  wikilinks: string[];
  /** Per-page reminder lead times in minutes (a Reminder column, or a Pikos export's `reminder`). */
  reminderMinutes: number[];
  /** iCal RRULE string (no "RRULE:" prefix). Set only when the source has a parseable rule and an anchor date. */
  rrule: string | null;
  /** Original ID from the source system (e.g. TickTick taskId). Used for parent resolution. */
  sourceId: string | null;
  /** Original parent ID from the source system. Resolved to Pikos parent_id post-import. */
  sourceParentId: string | null;
  /** Image references found in the body (markdown imports only). */
  imageRefs: ImageRef[];
  /** The page's file as `<vault folder>/<path in the vault>` (markdown imports only). The page
   *  keeps it, so a later import knows the file. The vault's name keeps apart two vaults that each
   *  have a `Daily.md`. */
  importPath?: string;
  /** The page an earlier import made from this file, if it's still in the workspace. */
  existingId?: string;
}

export interface ImportFolder {
  /** Stable key for linking pages → folders within a plan. */
  key: string;
  /** Display name (may be a flattened path like "Projects / Work"). */
  name: string;
}

/** Warning surfaced in the preview UI. */
export interface ImportWarning {
  type: "flattened_folder" | "unsupported_content" | "duplicate_folder" | "parse_error";
  message: string;
  /** Source file path or CSV row number for context. */
  source?: string;
}

/** Summary of what was skipped or transformed during parsing. */
export interface ImportMeta {
  /** Files/rows skipped entirely (not imported). */
  skipped: { count: number; reason: string }[];
  /** Transformations applied to imported data. */
  transformations: string[];
}

export interface ImportPlan {
  source: string;
  pages: ImportPage[];
  folders: ImportFolder[];
  warnings: ImportWarning[];
  meta: ImportMeta;
  /** Pages already here whose files are skipped. */
  existing?: TitledPage[];
  /** Vault root directory path (markdown imports only). Used to resolve image paths. */
  vaultRoot?: string;
}

/** Which Pikos field a CSV column maps to. */
export type PikosFieldKey =
  | "title"
  | "subtitle"
  | "body"
  | "folder"
  | "status"
  | "priority"
  | "tags"
  | "scheduledStart"
  | "scheduledEnd"
  | "createdAt"
  | "completedAt"
  | "updatedAt"
  | "sourceId"
  | "sourceParentId"
  | "reminder"
  | "repeat"
  | "skip";

export interface ColumnMapping {
  csvHeader: string;
  pikosField: PikosFieldKey;
  /** First few non-empty values from this column, for context in the UI. */
  sampleValues: string[];
}

/** Maps source values to Pikos values for the enum fields. */
export interface ValueMapping {
  field: "status" | "priority";
  entries: { sourceValue: string; targetValue: string }[];
}

export interface CSVMappingConfig {
  columnMappings: ColumnMapping[];
  valueMappings: ValueMapping[];
  /** Auto-detected source label, or null for unknown CSV. */
  detectedSource: string | null;
}
