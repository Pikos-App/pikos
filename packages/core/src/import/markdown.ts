import { format, isValid, parse, parseISO } from "date-fns";

import { NLP_PRIORITY_MAP } from "../constants/priorities";
import type { PagePriority, PageStatus } from "../types";
import { formatLocalISO, parseLocalISO } from "../utils/dates";
import { isOpen } from "../utils/page";
import { counted } from "./counted";
import { parseReminders, readRepeat } from "./repeatAndReminders";
import { isSkippedWord } from "./skippedWord";
import type {
  ImageRef,
  ImportFolder,
  ImportMeta,
  ImportPage,
  ImportPlan,
  ImportWarning,
} from "./types";

/** Known date formats from Obsidian Linter and common frontmatter conventions. */
const DATE_FORMATS = [
  "yyyy-MM-dd'T'HH:mm:ss",
  "yyyy-MM-dd'T'HH:mm",
  "yyyy-MM-dd",
  "EEEE, MMMM do yyyy, h:mm:ss a",
  "EEEE, MMMM do yyyy, h:mm a",
  "MMMM do yyyy, h:mm:ss a",
  "MMMM do yyyy",
  "MMMM d, yyyy",
  "MMM d, yyyy",
  "MM/dd/yyyy",
  "dd/MM/yyyy",
];

const REF = new Date(2000, 0, 1);

/** A date string as YYYY-MM-DD or YYYY-MM-DDTHH:MM:SS; null if unparseable. */
function parseDate(raw: string): string | null {
  const s = raw.replace(/^["']|["']$/g, "").trim();
  if (!s) return null;

  // ISO passes through, avoiding timezone shifting.
  const isoDay = /^\d{4}-\d{2}-\d{2}/.exec(s)?.[0];
  if (isoDay) return isValid(parseLocalISO(isoDay)) ? s : null;

  for (const fmt of DATE_FORMATS) {
    const d = parse(s, fmt, REF);
    if (isValid(d)) {
      const h = d.getHours();
      const min = d.getMinutes();
      const sec = d.getSeconds();
      if (h === 0 && min === 0 && sec === 0) return format(d, "yyyy-MM-dd");
      return format(d, "yyyy-MM-dd'T'HH:mm:ss");
    }
  }

  return null;
}

const ISO_TIME_RE =
  /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}):(\d{2})(:\d{2})?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/;

/** A page's start, end or done time in a form a page can hold: a zoned time becomes this device's
 *  wall clock, and a day whose time can't be read keeps the day alone. */
function parseSchedule(raw: string): string | null {
  const parsed = parseDate(raw);
  if (!parsed) return null;

  const day = parsed.slice(0, 10);
  const match = ISO_TIME_RE.exec(parsed);
  if (!match) return day;

  const [, , hour = "", minute = "", second = ":00", zone = ""] = match;
  const at = parseISO(`${day}T${hour.padStart(2, "0")}:${minute}${second}${zone}`);
  return isValid(at) ? formatLocalISO(at) : day;
}

interface Frontmatter {
  /** Null when the file has none, as an Obsidian note doesn't; a Pikos export always writes one. */
  title: string | null;
  subtitle: string | null;
  tags: string[];
  status: PageStatus;
  priority: PagePriority;
  scheduled: string | null;
  scheduledEnd: string | null;
  /** As written; whether the page can repeat depends on its other fields. */
  repeat: string;
  reminderMinutes: number[];
  completed: string | null;
  created: string | null;
  modified: string | null;
}

/** A YAML scalar's text. Inside double quotes only the escapes a Pikos export writes, `\\`,
 * `\"` and `\n`, are undone; inside single quotes `''` is a quote. */
function yamlScalar(raw: string): string {
  const s = raw.trim();
  const isQuoted = (quote: string) => s.length >= 2 && s.startsWith(quote) && s.endsWith(quote);

  if (isQuoted('"')) {
    return s
      .slice(1, -1)
      .replace(/\\(["\\n])/g, (_match, escaped: string) => (escaped === "n" ? "\n" : escaped));
  }
  if (isQuoted("'")) return s.slice(1, -1).replace(/''/g, "'");

  return s;
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/** The YAML subset Obsidian and Pikos exports use. */
export function parseFrontmatter(raw: string): { frontmatter: Frontmatter; body: string } {
  const match = FRONTMATTER_RE.exec(raw);
  const fm: Frontmatter = {
    completed: null,
    created: null,
    modified: null,
    priority: 0,
    reminderMinutes: [],
    repeat: "",
    scheduled: null,
    scheduledEnd: null,
    status: "not_started",
    subtitle: null,
    tags: [],
    title: null,
  };

  if (!match || !match[1]) return { body: raw, frontmatter: fm };

  const yaml = match[1];
  const body = raw.slice(match[0].length);

  for (const line of yaml.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (trimmed.startsWith("- ")) continue;

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) continue;

    const key = trimmed.slice(0, colonIdx).trim().toLowerCase();
    const rawValue = trimmed.slice(colonIdx + 1).trim();
    const value = yamlScalar(rawValue);

    switch (key) {
      case "title": {
        // A bare `title:` is a property left blank; an untitled Pikos page writes `title: ""`.
        const isBlank = rawValue === "";
        fm.title = isBlank ? null : value;
        break;
      }
      case "subtitle": {
        fm.subtitle = value || null;
        break;
      }
      case "tags": {
        if (value.startsWith("[")) {
          fm.tags = value.slice(1, -1).split(",").map(yamlScalar).filter(Boolean);
        } else if (value) {
          fm.tags = value
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean);
        } else {
          const lines = yaml.split("\n");
          const tagLineIdx = lines.findIndex((l) => l.trim().toLowerCase().startsWith("tags:"));
          if (tagLineIdx !== -1) {
            for (let i = tagLineIdx + 1; i < lines.length; i++) {
              const tl = lines[i]?.trim() ?? "";
              if (tl.startsWith("- ")) {
                fm.tags.push(yamlScalar(tl.slice(2)));
              } else {
                break;
              }
            }
          }
        }
        break;
      }
      case "status": {
        const lower = value.toLowerCase();
        if (lower === "done" || lower === "completed" || lower === "x") {
          fm.status = "done";
        } else if (isSkippedWord(value)) {
          fm.status = "skipped";
        }
        break;
      }
      case "priority": {
        const num = Number(value);
        // A fractional or out-of-range value (`2.5`) isn't a PagePriority, and force-casting it
        // would break create_page's i64 priority arg.
        if (Number.isInteger(num) && num >= 1 && num <= 4) {
          fm.priority = num as PagePriority;
        } else {
          const mapped = NLP_PRIORITY_MAP[value.toLowerCase()];
          if (mapped) fm.priority = mapped;
        }
        break;
      }
      case "due":
      case "scheduled": {
        const parsed = parseDate(value);
        if (parsed) fm.scheduled = parsed.slice(0, 10);
        break;
      }
      case "scheduled_start": {
        fm.scheduled = parseSchedule(value);
        break;
      }
      case "scheduled_end": {
        fm.scheduledEnd = parseSchedule(value);
        break;
      }
      case "repeat": {
        fm.repeat = value;
        break;
      }
      case "reminder": {
        fm.reminderMinutes = parseReminders(value);
        break;
      }
      case "completed": {
        fm.completed = parseSchedule(value);
        break;
      }
      case "created":
      case "date created":
      case "created_at": {
        const parsed = parseDate(value);
        if (parsed) fm.created = parsed;
        break;
      }
      case "modified":
      case "date modified":
      case "updated":
      case "updated_at": {
        const parsed = parseDate(value);
        if (parsed) fm.modified = parsed;
        break;
      }
    }
  }

  return { body, frontmatter: fm };
}

const WIKILINK_RE = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;

export function extractWikilinks(body: string): string[] {
  const links: string[] = [];
  let m;
  while ((m = WIKILINK_RE.exec(body)) !== null) {
    if (m[1]) links.push(m[1].trim());
  }
  return [...new Set(links)];
}

const IMAGE_EXT_PATTERN = "png|jpg|jpeg|gif|webp|svg|bmp|avif";

const WIKI_IMAGE_EXT_RE = new RegExp(
  `!\\[\\[([^\\]|]+\\.(?:${IMAGE_EXT_PATTERN}))(?:\\|[^\\]]*)?\\]\\]`,
  "gi"
);

/** Wiki-embed with no known image extension: speculative (an image or a note transclusion),
 *  tried during resolution and left as-is if it isn't an image. */
const WIKI_EMBED_ANY_RE = /!\[\[([^\]|]+?)(?:\|[^\]]*)?\]\]/gi;

/** Excludes http(s) URLs. */
const STANDARD_IMAGE_RE = new RegExp(
  `!\\[([^\\]]*)\\]\\((?!https?:\\/\\/)([^)]+\\.(?:${IMAGE_EXT_PATTERN}))\\)`,
  "gi"
);

export function extractImageRefs(body: string, fromDir = ""): ImageRef[] {
  const refs: { index: number; ref: ImageRef }[] = [];

  let m;
  WIKI_IMAGE_EXT_RE.lastIndex = 0;
  while ((m = WIKI_IMAGE_EXT_RE.exec(body)) !== null) {
    const sourcePath = m[1]?.trim();
    if (!sourcePath) continue;
    refs.push({
      index: m.index,
      ref: {
        altText:
          sourcePath
            .split("/")
            .pop()
            ?.replace(/\.[^.]+$/, "") ?? "",
        fromDir,
        fullMatch: m[0],
        sourcePath,
        syntax: "wiki",
      },
    });
  }

  const matchedRanges = refs.map((r) => ({
    end: r.index + r.ref.fullMatch.length,
    start: r.index,
  }));

  WIKI_EMBED_ANY_RE.lastIndex = 0;
  while ((m = WIKI_EMBED_ANY_RE.exec(body)) !== null) {
    const idx = m.index;
    if (matchedRanges.some((r) => idx >= r.start && idx < r.end)) continue;

    const sourcePath = m[1]?.trim();
    if (!sourcePath) continue;
    refs.push({
      index: idx,
      ref: {
        altText: sourcePath.split("/").pop() ?? "",
        fromDir,
        fullMatch: m[0],
        sourcePath,
        speculative: true,
        syntax: "wiki",
      },
    });
  }

  STANDARD_IMAGE_RE.lastIndex = 0;
  while ((m = STANDARD_IMAGE_RE.exec(body)) !== null) {
    const altText = m[1] ?? "";
    const sourcePath = m[2]!;
    refs.push({
      index: m.index,
      ref: {
        altText,
        fromDir,
        fullMatch: m[0],
        sourcePath,
        syntax: "standard",
      },
    });
  }

  return refs.sort((a, b) => a.index - b.index).map((r) => r.ref);
}

/** `rel` read from `dir`, both inside the vault; null when it climbs out. */
function joinVaultPath(dir: string, rel: string): string | null {
  const out: string[] = [];
  for (const segment of [...dir.split("/"), ...rel.split("/")]) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else {
      out.push(segment);
    }
  }
  return out.join("/");
}

/**
 * Where a reference's image may be, as vault-root paths, most likely first. A standard link is
 * relative to its file (CommonMark, and how a Pikos export writes one from a folder); Obsidian
 * can also write links, and writes embeds, from the vault root, so each kind tries the other
 * reading second. A path that climbs out of the vault is not a candidate.
 */
export function imageRefCandidates(ref: ImageRef): string[] {
  const fromFile = joinVaultPath(ref.fromDir, ref.sourcePath);
  const fromRoot = joinVaultPath("", ref.sourcePath);
  const ordered = ref.syntax === "standard" ? [fromFile, fromRoot] : [fromRoot, fromFile];
  return [...new Set(ordered.filter((p): p is string => p !== null))];
}

/** Obsidian callouts as blockquotes with a bold type label (`> [!note] Title` becomes
 * `> **Note:** Title`); multi-line bodies stay continuation lines. */
const CALLOUT_RE = /^(>\s*)\[!(\w+)\]\s*(.*)/gm;

export function transformCallouts(body: string): string {
  return body.replace(CALLOUT_RE, (_match, prefix: string, type: string, title: string) => {
    const label = type.charAt(0).toUpperCase() + type.slice(1).toLowerCase();
    if (title.trim()) {
      return `${prefix}**${label}:** ${title}`;
    }
    return `${prefix}**${label}:**`;
  });
}

const UNSUPPORTED_PATTERNS = [
  { label: "mermaid diagram", pattern: /```mermaid[\s\S]*?```/g },
  { label: "dataview query", pattern: /```dataview[\s\S]*?```/g },
];

function detectUnsupportedContent(body: string): string[] {
  const found: string[] = [];
  for (const { label, pattern } of UNSUPPORTED_PATTERNS) {
    if (pattern.test(body)) found.push(label);
    pattern.lastIndex = 0;
  }
  return found;
}

export interface VaultFile {
  /** Relative to the vault root. */
  path: string;
  content: string;
}

/** `vaultRoot` is the folder the files were read from. */
export function parseMarkdownVault(files: VaultFile[], vaultRoot = ""): ImportPlan {
  const vaultName = vaultRoot.split("/").filter(Boolean).pop() ?? "";
  const pages: ImportPage[] = [];
  const folderMap = new Map<string, ImportFolder>();
  const warnings: ImportWarning[] = [];

  const mdFiles = files.filter((f) => f.path.toLowerCase().endsWith(".md"));

  for (const file of mdFiles) {
    const { body, frontmatter } = parseFrontmatter(file.content);

    const parts = file.path.split("/");
    const filename = parts[parts.length - 1]!;
    const title = frontmatter.title ?? filename.replace(/\.md$/i, "");

    let folderKey: string | null = null;
    if (parts.length > 1) {
      const dirPath = parts.slice(0, -1).join(" / ");
      folderKey = dirPath;
      if (!folderMap.has(dirPath)) {
        folderMap.set(dirPath, { key: dirPath, name: dirPath });
      }
    }

    const unsupported = detectUnsupportedContent(body);
    if (unsupported.length > 0) {
      warnings.push({
        message: `Contains unsupported content: ${unsupported.join(", ")}`,
        source: file.path,
        type: "unsupported_content",
      });
    }

    const { problem, rrule } = readRepeat(frontmatter.repeat, {
      scheduledStart: frontmatter.scheduled,
      status: frontmatter.status,
    });
    if (problem) {
      warnings.push({
        message: `Has ${problem}`,
        source: file.path,
        type: "unsupported_content",
      });
    }

    const wikilinks = extractWikilinks(body);

    const imageRefs = extractImageRefs(body, parts.slice(0, -1).join("/"));

    const transformedBody = transformCallouts(body);

    pages.push({
      body: transformedBody,
      completedAt: isOpen(frontmatter) ? null : frontmatter.completed,
      createdAt: frontmatter.created,
      folderKey,
      imageRefs,
      // One form for an accented name, which a Mac and a synced folder can spell differently.
      importPath: `${vaultName}/${file.path}`.normalize("NFC"),
      priority: frontmatter.priority,
      reminderMinutes: frontmatter.reminderMinutes,
      rrule,
      scheduledEnd: frontmatter.scheduledEnd,
      scheduledStart: frontmatter.scheduled,
      sourceId: null,
      sourceParentId: null,
      status: frontmatter.status,
      subtitle: frontmatter.subtitle,
      tags: frontmatter.tags,
      title,
      updatedAt: frontmatter.modified,
      wikilinks,
    });
  }

  const meta: ImportMeta = {
    skipped: [],
    transformations: [],
  };

  const hasNestedFolder = mdFiles.some((f) => f.path.split("/").length > 2);
  if (hasNestedFolder) {
    meta.transformations.push(
      "Nested folder paths flattened (e.g. Projects/Work → Projects / Work)"
    );
  }

  const wikilinkPages = pages.filter((p) => p.wikilinks.length > 0).length;
  if (wikilinkPages > 0) {
    meta.transformations.push(
      `[[Links]] in ${counted(wikilinkPages, "page")} link to the page of that title, where there is one`
    );
  }

  return {
    folders: [...folderMap.values()],
    meta,
    pages,
    source: "markdown",
    ...(vaultRoot ? { vaultRoot } : {}),
    warnings,
  };
}
