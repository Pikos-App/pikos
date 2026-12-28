// MD path: markdown -> parseMarkdownVault -> convertMarkdownToTiptap -> editor.getJSON() ->
//          getMarkdown() -> parseMarkdownVault -> verify metadata and content.
// CSV path: CSV -> prepareCSVRows + applyMappings -> verify metadata -> build CSV -> re-parse.
//
// Both ends of the MD loop are tiptap-markdown, so it says nothing about the Markdown a vault export
// writes; that is the Rust exporter, covered by markdownExport.conformance.dom.test.ts.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import type { CSVMappingConfig, ImportPage, VaultFile } from "@pikos/core";
import {
  applyMappings,
  detectUniqueValues,
  parseMarkdownVault,
  prepareCSVRows,
  suggestColumnMappings,
  suggestValueMappings,
} from "@pikos/core";
import { createDocumentExtensions, Markdown } from "@pikos/editor-schema";
import type { JSONContent } from "@tiptap/core";
import { Editor } from "@tiptap/core";
import { describe, expect, it, vi } from "vitest";

import { convertMarkdownToTiptap, resolveImportImages } from "./hooks/useImport";

// Saves only a file that is really there, as the real command does.
vi.mock("@/shared/platform", () => ({
  getPlatform: () => ({
    saveAsset: (path: string) =>
      existsSync(path)
        ? Promise.resolve(`assets/${basename(path)}`)
        : Promise.reject(new Error("not found")),
  }),
}));

const FIXTURES = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../../crates/pikos-db/tests/fixtures"
);

function readVault(root: string): VaultFile[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return { content: readFileSync(path, "utf8"), path: relative(root, path) };
    });
}

/**
 * An editor with the production document schema: a round-trip test that doesn't use it can pass while
 * production breaks. Markdown parsing is overridden to match the importer (`breaks: true` for
 * Obsidian's non-CommonMark line breaks); its schema contribution is unchanged.
 */
function createTestEditor(): Editor {
  return new Editor({
    content: "",
    extensions: createDocumentExtensions({
      markdown: Markdown.configure({
        breaks: true,
        transformPastedText: false,
      }),
      resolveAssetUrl: (path) => `asset://${path}`,
    }),
  });
}

function tiptapJsonToMarkdown(json: JSONContent): string {
  const editor = createTestEditor();
  editor.commands.setContent(json);
  const storage = editor.storage as unknown as Record<string, { getMarkdown?: () => string }>;
  const md = storage["markdown"]?.getMarkdown?.() ?? "";
  editor.destroy();
  return md;
}

const RICH_MARKDOWN = `---
title: "Round Trip Test"
status: done
priority: 3
tags:
  - "testing"
  - "integration"
scheduled_start: "2026-04-15"
created: "2026-04-01T10:00:00"
updated: "2026-04-10T14:30:00"
---

# Main Heading

Some introductory text with **bold**, *italic*, and ~~strikethrough~~ formatting.

## Sub Heading

A paragraph with a [link](https://example.com) and some \`inline code\`.

- Bullet item one
- Bullet item two
- Bullet item three

1. Ordered item one
2. Ordered item two

- [ ] Unchecked task
- [x] Checked task

\`\`\`javascript
function hello() {
  console.log("world");
}
\`\`\`

> A blockquote with some wisdom.

| Name | Value | Notes |
| --- | --- | --- |
| Alpha | 1 | First |
| Beta | 2 | Second |

---

Final paragraph.
`;

const RICH_CSV = `Title,Content,Folder,Status,Priority,Tags,Start Date,End Date,Created At,Updated At,Completed At
"Project Alpha","This is the project description","Work",done,3,"planning, review",2026-04-15,2026-04-15T17:00:00,2026-04-01T10:00:00,2026-04-10T14:30:00,2026-04-10T14:30:00
"Quick Note","A simple note","Personal",not_started,0,"notes",,,2026-04-02T09:00:00,2026-04-02T09:00:00,
"High Priority Bug","Fix the login flow","Work",not_started,4,"bugs, urgent",2026-04-16T09:00:00,2026-04-16T12:00:00,2026-04-03T08:00:00,2026-04-03T08:00:00,
"Empty Task","","",not_started,0,"",,,2026-04-04T11:00:00,2026-04-04T11:00:00,
`;

describe("Markdown export re-import", () => {
  // qa: EXP-05:5
  it("brings back a real export's pages, folders and every image", async () => {
    const vault = join(FIXTURES, "markdown-vault");

    const plan = parseMarkdownVault(readVault(vault));

    const paris = plan.pages.find((p) => p.title === "Paris")!;
    const packing = plan.pages.find((p) => p.title === "Packing")!;
    expect(paris.folderKey).toBe("Trips");
    expect(paris.tags).toEqual(["travel"]);
    expect(paris.priority).toBe(2);
    expect(packing.folderKey).toBeNull();
    for (const page of [paris, packing]) {
      const { body, missing } = await resolveImportImages(page.body, page.imageRefs, vault);
      expect(missing).toEqual([]);
      expect(body).toContain("Day one");
      for (const name of readdirSync(join(vault, "assets"))) {
        expect(body).toContain(`(<assets/${name}>)`);
      }
    }
  });

  it("brings back titles a file name can't hold, and a timed block's start and end", () => {
    const files = readVault(join(FIXTURES, "markdown-vault-titles"));

    const plan = parseMarkdownVault(files);

    const byFile = (path: string) => plan.pages[files.findIndex((f) => f.path === path)]!;
    const timed = byFile("Budget_ Q3_.md");
    const second = byFile("Budget_ Q3_ 2.md");
    const slashed = byFile("C__Users__notes_.md");
    expect(timed.title).toBe("Budget: Q3?");
    expect(timed.scheduledStart).toBe("2026-06-02T15:00:00");
    expect(timed.scheduledEnd).toBe("2026-06-02T16:30:00");
    expect(second.title).toBe("Budget: Q3?");
    expect(second.scheduledStart).toBeNull();
    expect(slashed.title).toBe('C:\\Users\\"notes"');
    expect(slashed.tags).toEqual(["back\\slash"]);
  });

  // qa: EXP-05:5
  it("brings back a page's subtitle, repeat, reminders and done time", () => {
    const plan = parseMarkdownVault(readVault(join(FIXTURES, "markdown-vault-tasks")));

    const standup = plan.pages.find((p) => p.title === "Standup")!;
    const report = plan.pages.find((p) => p.title === "Report")!;
    expect(standup.subtitle).toBe('Room "4" \\ by the lift\nbring notes');
    expect(standup.scheduledStart).toBe("2026-06-01T09:00:00");
    expect(standup.rrule).toBe("FREQ=WEEKLY;BYDAY=MO,WE;INTERVAL=2");
    expect(standup.reminderMinutes).toEqual([0, 15]);
    expect(standup.completedAt).toBeNull();
    expect(report.subtitle).toBe("For the board");
    expect(report.status).toBe("done");
    expect(report.completedAt).toBe("2026-06-02T17:45:00");
    expect(plan.warnings).toEqual([]);
  });
});

describe("Markdown round-trip", () => {
  it("preserves metadata through import → export → re-import", () => {
    const files: VaultFile[] = [{ content: RICH_MARKDOWN, path: "test-note.md" }];
    const plan1 = parseMarkdownVault(files);
    expect(plan1.pages).toHaveLength(1);
    const page1 = plan1.pages[0]!;

    expect(page1.title).toBe("Round Trip Test");
    expect(page1.status).toBe("done");
    expect(page1.priority).toBe(3);
    expect(page1.tags).toEqual(["testing", "integration"]);
    expect(page1.scheduledStart).toBe("2026-04-15");
    expect(page1.createdAt).toBe("2026-04-01T10:00:00");

    const tiptapJson = convertMarkdownToTiptap(page1.body);
    const parsed = JSON.parse(tiptapJson) as JSONContent;

    const exportedMd = tiptapJsonToMarkdown(parsed);

    const frontmatter = [
      "---",
      `title: "Round Trip Test"`,
      "status: done",
      "priority: 3",
      "tags:",
      '  - "testing"',
      '  - "integration"',
      'scheduled_start: "2026-04-15"',
      'created: "2026-04-01T10:00:00"',
      'updated: "2026-04-10T14:30:00"',
      "---",
      "",
    ].join("\n");
    const fullExport = frontmatter + exportedMd;

    const files2: VaultFile[] = [{ content: fullExport, path: "test-note.md" }];
    const plan2 = parseMarkdownVault(files2);
    expect(plan2.pages).toHaveLength(1);
    const page2 = plan2.pages[0]!;

    expect(page2.title).toBe(page1.title);
    expect(page2.status).toBe(page1.status);
    expect(page2.priority).toBe(page1.priority);
    expect(page2.tags).toEqual(page1.tags);
    expect(page2.scheduledStart).toBe(page1.scheduledStart);
    expect(page2.createdAt).toBe(page1.createdAt);
  });

  it("preserves rich text structure through round-trip", () => {
    const files: VaultFile[] = [{ content: RICH_MARKDOWN, path: "rich.md" }];
    const plan = parseMarkdownVault(files);
    const tiptapJson = convertMarkdownToTiptap(plan.pages[0]!.body);
    const parsed = JSON.parse(tiptapJson) as JSONContent;

    const nodeTypes = (parsed.content ?? []).map((n) => n.type);
    expect(nodeTypes).toContain("heading");
    expect(nodeTypes).toContain("paragraph");
    expect(nodeTypes).toContain("bulletList");
    expect(nodeTypes).toContain("orderedList");
    expect(nodeTypes).toContain("taskList");
    expect(nodeTypes).toContain("codeBlock");
    expect(nodeTypes).toContain("blockquote");
    expect(nodeTypes).toContain("table");
    expect(nodeTypes).toContain("horizontalRule");

    const exportedMd = tiptapJsonToMarkdown(parsed);
    const reimportedJson = convertMarkdownToTiptap(exportedMd);
    const reparsed = JSON.parse(reimportedJson) as JSONContent;

    const nodeTypes2 = (reparsed.content ?? [])
      .filter((n) => n.type !== "paragraph" || (n.content && n.content.length > 0))
      .map((n) => n.type);

    expect(nodeTypes2).toContain("heading");
    expect(nodeTypes2).toContain("bulletList");
    expect(nodeTypes2).toContain("orderedList");
    expect(nodeTypes2).toContain("taskList");
    expect(nodeTypes2).toContain("codeBlock");
    expect(nodeTypes2).toContain("blockquote");
    expect(nodeTypes2).toContain("table");
    expect(nodeTypes2).toContain("horizontalRule");
  });

  it("preserves table content through round-trip", () => {
    const md = "| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |";
    const json = JSON.parse(convertMarkdownToTiptap(md)) as JSONContent;
    const table = json.content?.find((n) => n.type === "table");
    expect(table).toBeTruthy();

    expect(table!.content).toHaveLength(3);

    const exported = tiptapJsonToMarkdown(json);
    expect(exported).toContain("| A |");
    expect(exported).toContain("| 1 |");

    const reimported = JSON.parse(convertMarkdownToTiptap(exported)) as JSONContent;
    const table2 = reimported.content?.find((n) => n.type === "table");
    expect(table2).toBeTruthy();
    expect(table2!.content).toHaveLength(3);
  });

  it("preserves inline formatting marks", () => {
    const md = "**bold** *italic* ~~strike~~ `code` [link](https://example.com)";
    const json = JSON.parse(convertMarkdownToTiptap(md)) as JSONContent;
    const paragraph = json.content?.find((n) => n.type === "paragraph");
    const marks = (paragraph?.content ?? []).flatMap((n) => (n.marks ?? []).map((m) => m.type));

    expect(marks).toContain("bold");
    expect(marks).toContain("italic");
    expect(marks).toContain("strike");
    expect(marks).toContain("code");
    expect(marks).toContain("link");
  });

  it("preserves task list checked state", () => {
    const md = "- [ ] unchecked\n- [x] checked";
    const json = JSON.parse(convertMarkdownToTiptap(md)) as JSONContent;
    const taskList = json.content?.find((n) => n.type === "taskList");
    expect(taskList).toBeTruthy();

    const items = taskList!.content ?? [];
    expect(items).toHaveLength(2);
    expect(items[0]!.attrs?.["checked"]).toBe(false);
    expect(items[1]!.attrs?.["checked"]).toBe(true);

    const exported = tiptapJsonToMarkdown(json);
    expect(exported).toContain("[ ]");
    expect(exported).toContain("[x]");
  });

  it("preserves heading levels", () => {
    const md = "# H1\n\n## H2\n\n### H3";
    const json = JSON.parse(convertMarkdownToTiptap(md)) as JSONContent;
    const headings = (json.content ?? []).filter((n) => n.type === "heading");
    expect(headings).toHaveLength(3);
    expect(headings[0]!.attrs?.["level"]).toBe(1);
    expect(headings[1]!.attrs?.["level"]).toBe(2);
    expect(headings[2]!.attrs?.["level"]).toBe(3);

    const exported = tiptapJsonToMarkdown(json);
    expect(exported).toContain("# H1");
    expect(exported).toContain("## H2");
    expect(exported).toContain("### H3");
  });

  it("handles empty content gracefully", () => {
    const files: VaultFile[] = [{ content: "---\ntags: [test]\n---\n", path: "empty.md" }];
    const plan = parseMarkdownVault(files);
    expect(plan.pages[0]!.tags).toEqual(["test"]);
    expect(plan.pages[0]!.body.trim()).toBe("");
  });

  it("preserves code block language", () => {
    const md = '```python\nprint("hello")\n```';
    const json = JSON.parse(convertMarkdownToTiptap(md)) as JSONContent;
    const codeBlock = json.content?.find((n) => n.type === "codeBlock");
    expect(codeBlock?.attrs?.["language"]).toBe("python");

    const exported = tiptapJsonToMarkdown(json);
    expect(exported).toContain("```python");
  });
});

describe("CSV round-trip", () => {
  function parseCSVToPlan(csvContent: string) {
    const { headers, rows } = prepareCSVRows(csvContent);
    const { detectedSource, mappings } = suggestColumnMappings(headers, rows);
    const valueMappings: CSVMappingConfig["valueMappings"] = [];
    for (const cm of mappings) {
      if (cm.pikosField === "status" || cm.pikosField === "priority") {
        const uniqueVals = detectUniqueValues(rows, cm.csvHeader);
        if (uniqueVals.length > 0) {
          valueMappings.push(suggestValueMappings(cm.pikosField, uniqueVals, detectedSource));
        }
      }
    }
    return applyMappings(rows, {
      columnMappings: mappings,
      detectedSource,
      valueMappings,
    });
  }

  function exportPagesToCsv(pages: ImportPage[], folderNames: Map<string, string>): string {
    let csv =
      "Title,Content,Folder,Status,Priority,Tags,Start Date,End Date,Created At,Updated At,Completed At\n";
    for (const p of pages) {
      const esc = (s: string) =>
        s.includes(",") || s.includes("\n") || s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s;
      const folder = p.folderKey ? (folderNames.get(p.folderKey) ?? p.folderKey) : "";
      csv +=
        [
          esc(p.title),
          esc(p.body),
          esc(folder),
          esc(p.status),
          String(p.priority),
          esc(p.tags.join(", ")),
          esc(p.scheduledStart ?? ""),
          esc(p.scheduledEnd ?? ""),
          esc(p.createdAt ?? ""),
          esc(p.updatedAt ?? ""),
          esc(p.completedAt ?? ""),
        ].join(",") + "\n";
    }
    return csv;
  }

  // qa: EXP-06:2
  it("re-imports a real CSV export with its repeat and reminders", () => {
    const exported = readFileSync(join(FIXTURES, "csv-export.csv"), "utf8");

    const plan = parseCSVToPlan(exported);

    const standup = plan.pages.find((p) => p.title === "Standup")!;
    expect(standup.rrule).toBe("FREQ=WEEKLY;BYDAY=MO,WE;INTERVAL=2");
    expect(standup.scheduledStart).toBe("2026-06-01T09:00:00");
    expect(standup.reminderMinutes).toEqual([0, 15]);
    expect(standup.subtitle).toBe("Room 4, by the lift");
    expect(standup.priority).toBe(3);
    expect(standup.tags).toEqual(["team"]);
    const plain = plan.pages.find((p) => p.title === "Plain note")!;
    expect(plain.subtitle).toBeNull();
    expect(plain.rrule).toBeNull();
    expect(plain.reminderMinutes).toEqual([]);
    expect(plan.warnings).toEqual([]);
  });

  it("preserves page metadata through import → export → re-import", () => {
    const plan1 = parseCSVToPlan(RICH_CSV);
    expect(plan1.pages).toHaveLength(4);

    const alpha = plan1.pages.find((p) => p.title === "Project Alpha")!;
    expect(alpha.status).toBe("done");
    expect(alpha.priority).toBe(3);
    expect(alpha.tags).toEqual(["planning", "review"]);
    expect(alpha.folderKey).toBe("Work");

    const folderNames = new Map(plan1.folders.map((f) => [f.key, f.name]));
    const exported = exportPagesToCsv(plan1.pages, folderNames);

    const plan2 = parseCSVToPlan(exported);
    expect(plan2.pages).toHaveLength(4);

    const alpha2 = plan2.pages.find((p) => p.title === "Project Alpha")!;
    expect(alpha2.status).toBe(alpha.status);
    expect(alpha2.priority).toBe(alpha.priority);
    expect(alpha2.tags).toEqual(alpha.tags);
    expect(alpha2.folderKey).toBe(alpha.folderKey);
    expect(alpha2.scheduledStart).toBe(alpha.scheduledStart);
  });

  it("preserves all pages through round-trip", () => {
    const plan1 = parseCSVToPlan(RICH_CSV);
    const folderNames = new Map(plan1.folders.map((f) => [f.key, f.name]));
    const exported = exportPagesToCsv(plan1.pages, folderNames);
    const plan2 = parseCSVToPlan(exported);

    expect(plan2.pages).toHaveLength(plan1.pages.length);
    for (const p1 of plan1.pages) {
      const p2 = plan2.pages.find((p) => p.title === p1.title);
      expect(p2).toBeTruthy();
      expect(p2!.status).toBe(p1.status);
      expect(p2!.priority).toBe(p1.priority);
      expect(p2!.folderKey).toBe(p1.folderKey);
    }
  });

  it("handles special characters in fields", () => {
    const csv = `Title,Content,Folder,Status,Priority,Tags
"Title with ""quotes""","Content with, commas","My ""Folder""",not_started,0,"tag1, tag2"
"Multiline
Title","Body text","Folder",done,2,"test"
`;
    const plan1 = parseCSVToPlan(csv);
    expect(plan1.pages).toHaveLength(2);
    expect(plan1.pages[0]!.title).toBe('Title with "quotes"');

    const folderNames = new Map(plan1.folders.map((f) => [f.key, f.name]));
    const exported = exportPagesToCsv(plan1.pages, folderNames);
    const plan2 = parseCSVToPlan(exported);
    expect(plan2.pages[0]!.title).toBe(plan1.pages[0]!.title);
  });

  it("preserves folder assignments", () => {
    const plan1 = parseCSVToPlan(RICH_CSV);
    const workPages = plan1.pages.filter((p) => p.folderKey === "Work");
    const personalPages = plan1.pages.filter((p) => p.folderKey === "Personal");
    const inboxPages = plan1.pages.filter((p) => p.folderKey === null);

    expect(workPages).toHaveLength(2);
    expect(personalPages).toHaveLength(1);
    expect(inboxPages).toHaveLength(1);

    const folderNames = new Map(plan1.folders.map((f) => [f.key, f.name]));
    const exported = exportPagesToCsv(plan1.pages, folderNames);
    const plan2 = parseCSVToPlan(exported);

    expect(plan2.pages.filter((p) => p.folderKey === "Work")).toHaveLength(2);
    expect(plan2.pages.filter((p) => p.folderKey === "Personal")).toHaveLength(1);
    expect(plan2.pages.filter((p) => p.folderKey === null)).toHaveLength(1);
  });

  it("preserves scheduled dates", () => {
    const plan = parseCSVToPlan(RICH_CSV);
    const bug = plan.pages.find((p) => p.title === "High Priority Bug")!;
    expect(bug.scheduledStart).toBeTruthy();

    const folderNames = new Map(plan.folders.map((f) => [f.key, f.name]));
    const exported = exportPagesToCsv(plan.pages, folderNames);
    const plan2 = parseCSVToPlan(exported);
    const bug2 = plan2.pages.find((p) => p.title === "High Priority Bug")!;
    expect(bug2.scheduledStart).toBe(bug.scheduledStart);
  });

  it("handles empty body and tags gracefully", () => {
    const plan = parseCSVToPlan(RICH_CSV);
    const empty = plan.pages.find((p) => p.title === "Empty Task")!;
    expect(empty.body).toBe("");
    expect(empty.tags).toEqual([]);

    const folderNames = new Map(plan.folders.map((f) => [f.key, f.name]));
    const exported = exportPagesToCsv(plan.pages, folderNames);
    const plan2 = parseCSVToPlan(exported);
    const empty2 = plan2.pages.find((p) => p.title === "Empty Task")!;
    expect(empty2.body).toBe("");
    expect(empty2.tags).toEqual([]);
  });

  it("maps new heuristic headers correctly", () => {
    const csv = `Title,Start Date,End Date,Updated At,Completed At,Priority
"Task A",2026-05-01,2026-05-01T17:00:00,2026-04-30T12:00:00,2026-05-01T18:00:00,3
"Task B",,,,, 0
`;
    const plan = parseCSVToPlan(csv);
    const a = plan.pages.find((p) => p.title === "Task A")!;
    expect(a.scheduledStart).toBe("2026-05-01");
    expect(a.scheduledEnd).toContain("2026-05-01");
    expect(a.updatedAt).toContain("2026-04-30");
    expect(a.completedAt).toContain("2026-05-01");
    expect(a.priority).toBe(3);
  });

  it("maps numeric priority values in generic mode", () => {
    const csv = `Title,Priority
"None",0
"Urgent",1
"High",2
"Medium",3
"Low",4
`;
    const plan = parseCSVToPlan(csv);
    expect(plan.pages.map((p) => p.priority)).toEqual([0, 1, 2, 3, 4]);
  });
});
