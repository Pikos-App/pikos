import { NoopPlatformAdapter } from "@pikos/core";
import { act, cleanup, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { setPlatform } from "@/shared/platform";
import { renderHookWithProviders } from "@/test/renderWithProviders";

import { useExportPage } from "./useExportPage";

afterEach(() => {
  cleanup();
  setPlatform(null);
});

async function renderReady() {
  const hook = renderHookWithProviders(() => ({
    exporter: useExportPage(),
    undo: useUndoDelete(),
    workspace: useWorkspace(),
  }));
  await waitFor(() => expect(hook.result.current.workspace.storage).not.toBeNull());
  return hook;
}

describe("useExportPage", () => {
  it("writes the page and shows its file in Finder, with no notice over it", async () => {
    const platform = new NoopPlatformAdapter();
    setPlatform(platform);
    const hook = await renderReady();

    await act(() => hook.result.current.exporter.exportPage({ id: "page-1" }));

    expect(platform.calls).toContainEqual({ args: ["/mock/page-1.md"], method: "revealInDir" });
    expect(hook.result.current.undo.toastItems).toEqual([]);
  });

  it("says where the file went when Finder can't show it", async () => {
    const platform = new NoopPlatformAdapter();
    vi.spyOn(platform, "revealInDir").mockRejectedValueOnce(new Error("no file manager"));
    setPlatform(platform);
    const hook = await renderReady();

    await act(() => hook.result.current.exporter.exportPage({ id: "page-1" }));

    expect(hook.result.current.undo.toastItems.map((toast) => toast.label)).toEqual([
      "Exported to Downloads",
    ]);
  });

  it("says what the page's file is missing, and still shows it in Finder", async () => {
    const platform = new NoopPlatformAdapter();
    setPlatform(platform);
    const hook = await renderReady();
    vi.spyOn(hook.result.current.workspace.storage!, "exportPageMarkdown").mockResolvedValueOnce({
      path: "/mock/page-1.md",
      shortfall: "1 image isn’t in the export.",
    });

    await act(() => hook.result.current.exporter.exportPage({ id: "page-1" }));

    expect(hook.result.current.undo.toastItems.map((toast) => toast.label)).toEqual([
      "Exported to Downloads. 1 image isn’t in the export.",
    ]);
    expect(platform.calls).toContainEqual({ args: ["/mock/page-1.md"], method: "revealInDir" });
  });

  it("opens nothing when the page can't be written", async () => {
    const platform = new NoopPlatformAdapter();
    setPlatform(platform);
    const hook = await renderReady();
    vi.spyOn(hook.result.current.workspace.storage!, "exportPageMarkdown").mockRejectedValueOnce(
      new Error("disk full")
    );

    await act(() => hook.result.current.exporter.exportPage({ id: "page-1" }));

    expect(platform.calls.map((c) => c.method)).not.toContain("revealInDir");
  });
});
