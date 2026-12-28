// Error-path coverage for useImport: each underlying call throws with a leaky message, and
// state.message must carry the friendly verb but not the raw text.

import type { CSVMappingConfig, ImportPage } from "@pikos/core";
import { applyMappings, prepareCSVRows } from "@pikos/core";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useImport } from "./useImport";

const platform = vi.hoisted(() => ({
  readDir: vi.fn(),
  readTextFile: vi.fn(),
  saveAsset: vi.fn(),
}));
vi.mock("@/shared/platform", () => ({ getPlatform: () => platform }));

vi.mock("@pikos/core", async () => {
  const actual = await vi.importActual<typeof import("@pikos/core")>("@pikos/core");
  return {
    ...actual,
    applyMappings: vi.fn(actual.applyMappings),
    prepareCSVRows: vi.fn(actual.prepareCSVRows),
  };
});

const logged = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("@/shared/logger", async () => {
  const actual = await vi.importActual<typeof import("@/shared/logger")>("@/shared/logger");
  return {
    ...actual,
    createLogger: () => ({ debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: logged.warn }),
  };
});

const importBatchMock = vi.fn();
vi.mock("@/shared/context/ImportContext", () => ({
  useImportBatch: () => ({
    clearLastImport: vi.fn(),
    importBatch: importBatchMock,
    lastImportResult: null,
    undoLastImport: vi.fn(),
  }),
}));

vi.mock("@/shared/context/PagesContext", () => ({
  usePages: () => ({
    softDeleteFolder: vi.fn(),
    softDeletePage: vi.fn(),
  }),
}));

vi.mock("@/shared/context/WorkspaceContext", () => ({
  useWorkspace: () => ({ storage: { backupBeforeImport: vi.fn() } }),
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("parseMarkdownDir error path", () => {
  it("translates readDir failures to friendly copy with the vault-read verb", async () => {
    // Real backend errors here can echo filesystem paths (incl. usernames).
    platform.readDir.mockRejectedValueOnce(new Error("ENOENT: /tmp/secret-vault not found"));

    const { result } = renderHook(() => useImport());

    await act(async () => {
      await result.current.parseMarkdownDir("/tmp/secret-vault");
    });

    expect(result.current.state.step).toBe("error");
    if (result.current.state.step !== "error") return;
    expect(result.current.state.message).toContain("reading your Markdown vault");
    expect(result.current.state.message).not.toContain("/tmp/secret-vault");
    expect(result.current.state.message).not.toContain("ENOENT");
  });
});

describe("parseCSVFile error path", () => {
  it("translates parser failures to friendly copy with the CSV-parse verb", () => {
    vi.mocked(prepareCSVRows).mockImplementationOnce(() => {
      throw new Error("Unterminated quote at row 42, column 'Notes': 'private data'");
    });

    const { result } = renderHook(() => useImport());

    act(() => {
      result.current.parseCSVFile("any,csv,content");
    });

    expect(result.current.state.step).toBe("error");
    if (result.current.state.step !== "error") return;
    expect(result.current.state.message).toContain("parsing your CSV");
    expect(result.current.state.message).not.toContain("private data");
    expect(result.current.state.message).not.toContain("Unterminated quote");
  });
});

describe("applyCSVMapping error path", () => {
  it("translates mapping failures to friendly copy with the mapping verb", () => {
    vi.mocked(prepareCSVRows).mockImplementationOnce(() => ({
      headers: ["title", "status"],
      rows: [{ status: "todo", title: "task one" }],
    }));
    vi.mocked(applyMappings).mockImplementationOnce(() => {
      throw new Error("Internal mapping bug: column 'xyz' undefined");
    });

    const { result } = renderHook(() => useImport());

    act(() => {
      result.current.parseCSVFile("title,status\ntask one,todo");
    });
    expect(result.current.state.step).toBe("mapping");

    act(() => {
      const config: CSVMappingConfig = {
        columnMappings: [],
        detectedSource: "generic",
        valueMappings: [],
      };
      result.current.applyCSVMapping(config);
    });

    expect(result.current.state.step).toBe("error");
    if (result.current.state.step !== "error") return;
    expect(result.current.state.message).toContain("applying your column mapping");
    expect(result.current.state.message).not.toContain("xyz");
    expect(result.current.state.message).not.toContain("Internal mapping bug");
  });
});

describe("executeImport error path", () => {
  it("translates batch failures to friendly copy with the import-run verb", async () => {
    importBatchMock.mockRejectedValueOnce(
      new Error("near INSERT: SQL syntax error on row 'TOP SECRET TITLE'")
    );

    const { result } = renderHook(() => useImport());

    await act(async () => {
      await result.current.executeImport({
        folders: [],
        meta: { skipped: [], transformations: [] },
        pages: [
          {
            body: "",
            completedAt: null,
            createdAt: null,
            folderKey: null,
            imageRefs: [],
            priority: 0,
            reminderMinutes: [],
            rrule: null,
            scheduledEnd: null,
            scheduledStart: null,
            sourceId: null,
            sourceParentId: null,
            status: "not_started",
            subtitle: null,
            tags: [],
            title: "Test page",
            updatedAt: null,
            wikilinks: [],
          },
        ],
        source: "csv",
        warnings: [],
      });
    });

    expect(result.current.state.step).toBe("error");
    if (result.current.state.step !== "error") return;
    expect(result.current.state.message).toContain("running the import");
    expect(result.current.state.message).not.toContain("TOP SECRET TITLE");
    expect(result.current.state.message).not.toContain("SQL syntax error");
  });
});

describe("executeImport with images it can't find", () => {
  function pageWithImages(title: string, images: string[]): ImportPage {
    return {
      body: images.map((image) => `![](${image})`).join("\n"),
      completedAt: null,
      createdAt: null,
      folderKey: null,
      imageRefs: images.map((image) => ({
        altText: "",
        fromDir: "",
        fullMatch: `![](${image})`,
        sourcePath: image,
        syntax: "standard",
      })),
      priority: 0,
      reminderMinutes: [],
      rrule: null,
      scheduledEnd: null,
      scheduledStart: null,
      sourceId: null,
      sourceParentId: null,
      status: "not_started",
      subtitle: null,
      tags: [],
      title,
      updatedAt: null,
      wikilinks: [],
    };
  }

  it("logs one line for the whole import, not one per image", async () => {
    platform.saveAsset.mockRejectedValue(new Error("not found"));
    importBatchMock.mockResolvedValueOnce({ folderIds: [], pageIds: ["a", "b"] });

    const { result } = renderHook(() => useImport());

    await act(async () => {
      await result.current.executeImport({
        folders: [],
        meta: { skipped: [], transformations: [] },
        pages: [pageWithImages("One", ["a.png", "b.png"]), pageWithImages("Two", ["c.png"])],
        source: "markdown",
        vaultRoot: "/vault",
        warnings: [],
      });
    });

    const { state } = result.current;
    expect(state.step === "done" && state.missingImages).toHaveLength(3);
    const imageLines = logged.warn.mock.calls.filter(([msg]) => String(msg).includes("image"));
    expect(imageLines).toHaveLength(1);
    expect(String(imageLines[0]?.[0])).toContain("3");
    expect(String(imageLines[0]?.[0])).not.toContain("a.png");
  });
});
