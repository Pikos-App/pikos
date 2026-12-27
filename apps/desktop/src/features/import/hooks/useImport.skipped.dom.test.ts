import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useImport } from "./useImport";

const platform = vi.hoisted(() => ({ readDir: vi.fn(), readTextFile: vi.fn() }));
vi.mock("@/shared/platform", () => ({ getPlatform: () => platform }));
vi.mock("@/shared/context/ImportContext", () => ({
  useImportBatch: () => ({ importBatch: vi.fn() }),
}));
vi.mock("@/shared/context/PagesContext", () => ({ usePages: () => ({}) }));
vi.mock("@/shared/context/WorkspaceContext", () => ({
  useWorkspace: () => ({ storage: { listImportedPages: () => Promise.resolve([]) } }),
}));

/** What the preview says it skipped in a vault of `files`, by path; a note's value is its text. */
async function skippedIn(files: Record<string, string>) {
  platform.readDir.mockImplementation((dir: string) => {
    const inDir = Object.keys(files)
      .map((path) => `/vault/${path}`)
      .filter((path) => path.startsWith(`${dir}/`))
      .map((path) => path.slice(dir.length + 1).split("/"));
    const isDirectory = new Map(inDir.map((parts) => [parts[0]!, parts.length > 1]));

    return Promise.resolve([...isDirectory].map(([name, isDir]) => ({ isDirectory: isDir, name })));
  });
  platform.readTextFile.mockImplementation((path: string) =>
    Promise.resolve(files[path.replace("/vault/", "")])
  );

  const { result } = renderHook(() => useImport());
  await act(() => result.current.parseMarkdownDir("/vault"));

  const { state } = result.current;
  if (state.step !== "preview") throw new Error(`no preview: ${state.step}`);

  return state.plan.meta.skipped;
}

describe("the files a Markdown import says it skipped", () => {
  it("leaves out every image a note shows, however the note links to it", async () => {
    const skipped = await skippedIn({
      "assets/map.png": "",
      "assets/tower.png": "",
      "Embed.md": "![[Photo]] and ![[assets/MAP.png]]",
      "Photo.png": "",
      "Trips/Paris.md": "![](../assets/tower.png)",
    });

    expect(skipped).toEqual([]);
  });

  it("counts a file no note shows, one or several", async () => {
    const note = "![](used.png)";

    expect(await skippedIn({ "Note.md": note, "spare.png": "", "used.png": "" })).toEqual([
      { count: 1, reason: "non-Markdown file (images, PDFs, etc.)" },
    ]);
    expect(
      await skippedIn({ "bill.pdf": "", "Note.md": note, "spare.png": "", "used.png": "" })
    ).toEqual([{ count: 2, reason: "non-Markdown files (images, PDFs, etc.)" }]);
  });
});
