import { MockStorageAdapter } from "@pikos/core/testing";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type { Editor } from "@tiptap/react";
import { useEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { EditorSettingsProvider } from "@/shared/context/EditorSettingsContext";
import { usePages } from "@/shared/context/PagesContext";
import { useUI } from "@/shared/context/UIContext";
import { useUndoDelete } from "@/shared/context/UndoDeleteContext";
import { useWorkspace } from "@/shared/context/WorkspaceContext";
import { renderWithProviders } from "@/test/renderWithProviders";

import { EditorPane } from "./EditorPane";

const LINKING_BODY = JSON.stringify({
  content: [
    {
      content: [
        { text: "See ", type: "text" },
        { attrs: { pageId: "target-1", title: "Plans" }, type: "pageLink" },
      ],
      type: "paragraph",
    },
  ],
  type: "doc",
});

HTMLElement.prototype.scrollTo = () => {};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

interface App {
  pages: ReturnType<typeof usePages>;
  ui: ReturnType<typeof useUI>;
  undo: ReturnType<typeof useUndoDelete>;
  workspace: ReturnType<typeof useWorkspace>;
}

function Probe({ onApp }: { onApp: (app: App) => void }) {
  const app = {
    pages: usePages(),
    ui: useUI(),
    undo: useUndoDelete(),
    workspace: useWorkspace(),
  };
  useEffect(() => {
    onApp(app);
  });

  return null;
}

it("opens a page holding a page link without React refusing a flushSync mid-commit", async () => {
  let latest: App | null = null;
  renderWithProviders(
    <EditorSettingsProvider>
      <TooltipProvider>
        <EditorPane />
        <Probe onApp={(app) => (latest = app)} />
      </TooltipProvider>
    </EditorSettingsProvider>
  );
  const app = () => latest!;

  await act(async () => {
    await app().workspace.selectWorkspace();
  });
  let ids: string[] = [];
  await act(async () => {
    ids = [
      (await app().pages.createPage({ title: "Plain" })).id,
      (await app().pages.createPage({ content: LINKING_BODY, title: "Linking" })).id,
    ];
  });
  await act(async () => {
    app().ui.openPage(ids[0]!);
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  const consoleError = vi.spyOn(console, "error");

  await act(async () => {
    app().ui.openPage(ids[1]!);
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

  expect(await screen.findByRole("button", { name: "Plans" })).toBeInTheDocument();
  const flushSyncWarnings = consoleError.mock.calls.filter((args) =>
    String(args[0]).includes("flushSync")
  );
  expect(flushSyncWarnings).toEqual([]);
});

it("opens a page without React finding two parts of the pane under one key", async () => {
  let latest: App | null = null;
  renderWithProviders(
    <EditorSettingsProvider>
      <TooltipProvider>
        <EditorPane />
        <Probe onApp={(app) => (latest = app)} />
      </TooltipProvider>
    </EditorSettingsProvider>
  );
  const app = () => latest!;
  await act(async () => {
    await app().workspace.selectWorkspace();
  });
  let id = "";
  await act(async () => {
    id = (await app().pages.createPage({ title: "Draft" })).id;
  });
  const consoleError = vi.spyOn(console, "error");

  act(() => app().ui.openPage(id));
  await screen.findByRole("textbox", { name: "Page content" });

  const sameKeyErrors = consoleError.mock.calls.filter((args) =>
    String(args[0]).includes("same key")
  );
  expect(sameKeyErrors).toEqual([]);
});

it("writes words typed just before a delete ahead of it, and Undo restores after both", async () => {
  let latest: App | null = null;
  renderWithProviders(
    <EditorSettingsProvider>
      <TooltipProvider>
        <EditorPane />
        <Probe onApp={(app) => (latest = app)} />
      </TooltipProvider>
    </EditorSettingsProvider>
  );
  const app = () => latest!;
  await act(async () => {
    await app().workspace.selectWorkspace();
  });
  let id = "";
  await act(async () => {
    id = (await app().pages.createPage({ title: "Draft" })).id;
  });
  await act(async () => {
    app().ui.openPage(id);
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  const writes: string[] = [];
  for (const method of ["updatePage", "softDeletePage", "restorePage"] as const) {
    const original = MockStorageAdapter.prototype[method] as (...args: unknown[]) => unknown;
    vi.spyOn(MockStorageAdapter.prototype, method).mockImplementation(function (
      this: MockStorageAdapter,
      ...args: unknown[]
    ) {
      writes.push(method);
      return original.apply(this, args) as never;
    });
  }

  const body = await screen.findByRole("textbox", { name: "Page content" });
  await act(async () => {
    (body as HTMLElement & { editor: Editor }).editor.commands.insertContent("last words");
    app().undo.requestDeletePage({ id, title: "Draft" });
    await Promise.resolve();
  });
  await act(async () => {
    app().undo.toastItems[0]!.action!.onClick();
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

  expect(writes).toEqual(["updatePage", "softDeletePage", "restorePage"]);
});

it("retrying a save that failed sends the typed body again", async () => {
  let latest: App | null = null;
  renderWithProviders(
    <EditorSettingsProvider>
      <TooltipProvider>
        <EditorPane />
        <Probe onApp={(app) => (latest = app)} />
      </TooltipProvider>
    </EditorSettingsProvider>
  );
  const app = () => latest!;

  await act(async () => {
    await app().workspace.selectWorkspace();
  });
  let id = "";
  await act(async () => {
    id = (await app().pages.createPage({ title: "Draft" })).id;
  });
  await act(async () => {
    app().ui.openPage(id);
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  const updatePage = vi
    .spyOn(MockStorageAdapter.prototype, "updatePage")
    .mockRejectedValueOnce(new Error("disk full"));

  const body = await screen.findByRole("textbox", { name: "Page content" });
  act(() => {
    (body as HTMLElement & { editor: Editor }).editor.commands.insertContent("typed");
  });
  const retry = await screen.findByRole(
    "button",
    { name: "Not saved. Try saving again" },
    { timeout: 3000 }
  );
  const failed = updatePage.mock.calls[0]!;
  fireEvent.click(retry);

  await waitFor(() => expect(updatePage).toHaveBeenCalledTimes(2), { timeout: 3000 });
  expect(updatePage.mock.calls[1]).toEqual(failed);
  expect(failed[1].content).toContain("typed");
});

it("a title that fails to save stays as typed, and goes out again from Not saved", async () => {
  let latest: App | null = null;
  renderWithProviders(
    <EditorSettingsProvider>
      <TooltipProvider>
        <EditorPane />
        <Probe onApp={(app) => (latest = app)} />
      </TooltipProvider>
    </EditorSettingsProvider>
  );
  const app = () => latest!;
  await act(async () => {
    await app().workspace.selectWorkspace();
  });
  let id = "";
  await act(async () => {
    id = (await app().pages.createPage({ title: "Draft" })).id;
  });
  await act(async () => {
    app().ui.openPage(id);
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
  const updatePage = vi
    .spyOn(MockStorageAdapter.prototype, "updatePage")
    .mockRejectedValueOnce(new Error("disk full"));

  fireEvent.click(screen.getByRole("button", { name: "Page title" }));
  const field = screen.getByRole("textbox", { name: "Page title" });
  fireEvent.change(field, { target: { value: "Draft for Sam" } });
  const retry = await screen.findByRole(
    "button",
    { name: "Not saved. Try saving again" },
    { timeout: 3000 }
  );
  expect(field).toHaveValue("Draft for Sam");

  fireEvent.click(retry);

  await waitFor(() => expect(updatePage).toHaveBeenCalledTimes(2));
  expect(updatePage.mock.calls[1]).toEqual([id, { title: "Draft for Sam" }]);
  await waitFor(() => expect(retry).not.toBeInTheDocument());
});
