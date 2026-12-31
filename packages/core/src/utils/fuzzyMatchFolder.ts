import type { Folder } from "../types";

/**
 * Resolves the parser's `folderQuery` to a Folder: exact case-insensitive match, then prefix,
 * then substring; null when none match. A "~folder" can't hold a space, so a hyphenated query that
 * matches nothing is tried again with spaces: "~side-project" is "Side Project". The CLI resolves the same queries through
 * `pikos_db::fuzzy_match_folder`; both answer to `tests/fixtures/folder-matching.json`.
 */
export function fuzzyMatchFolder(query: string, folders: Folder[]): Folder | null {
  if (!query) return null;
  const normalizedQuery = query.toLowerCase();
  const spacedQuery = normalizedQuery.replace(/-/g, " ");
  return matchByTier(normalizedQuery, folders) ?? matchByTier(spacedQuery, folders);
}

function matchByTier(normalizedQuery: string, folders: Folder[]): Folder | null {
  return (
    folders.find((folder) => folder.name.toLowerCase() === normalizedQuery) ??
    folders.find((folder) => folder.name.toLowerCase().startsWith(normalizedQuery)) ??
    folders.find((folder) => folder.name.toLowerCase().includes(normalizedQuery)) ??
    null
  );
}
