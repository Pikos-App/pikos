import type { PageUpdate, StorageAdapter } from "@pikos/core";
import { StorageError } from "@pikos/core";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { subscribeNotices } from "@/shared/events/noticeBus";
import { flushPendingWrites, onFlushPending } from "@/shared/pendingWrites";
import type { WriteMirror } from "@/shared/viewCache/writeMirror";

import { usePageWriteQueue } from "./usePageWriteQueue";

type CloseHandler = (event: { preventDefault: () => void }) => Promise<void>;

const closeHandlers: CloseHandler[] = [];
const destroy = vi.fn(() => Promise.resolve());

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    destroy,
    onCloseRequested: (handler: CloseHandler) => {
      closeHandlers.push(handler);
      return Promise.resolve(() => {});
    },
  }),
}));

const mirror = {
  capture: (fn: () => void) => {
    fn();
    return [];
  },
  confirm: () => Promise.resolve(),
  confirmRow: () => {},
  fail: () => {},
  patch: () => {},
} as unknown as WriteMirror;

beforeEach(() => {
  vi.stubEnv("VITE_TEST_MODE", "false");
  closeHandlers.length = 0;
  destroy.mockClear();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it("closing the window writes an edit still waiting in the editor's autosave before it goes", async () => {
  const updatePage = vi.fn((id: string) => Promise.resolve({ id }));
  const adapter = { updatePage } as unknown as StorageAdapter;
  const { result } = renderHook(() => usePageWriteQueue({ adapter, emit: vi.fn(), mirror }));
  const off = onFlushPending(() => {
    result.current.updatePage("p1", { content: "typed just before quitting" });
  });

  await waitFor(() => expect(closeHandlers).toHaveLength(1));
  await act(() => closeHandlers[0]!({ preventDefault: () => {} }));
  off();

  expect(updatePage).toHaveBeenCalledWith("p1", { content: "typed just before quitting" });
  expect(destroy).toHaveBeenCalledOnce();
  expect(updatePage.mock.invocationCallOrder[0]!).toBeLessThan(
    destroy.mock.invocationCallOrder[0]!
  );
});

it("typing that coalesces with a body still waiting is saved over the body stored, not the waiting one", async () => {
  const updatePage = vi.fn((id: string) => Promise.resolve({ id }));
  const adapter = { updatePage } as unknown as StorageAdapter;
  const { result } = renderHook(() => usePageWriteQueue({ adapter, emit: vi.fn(), mirror }));

  result.current.updatePage("p1", { baseContent: "stored", content: "first" });
  result.current.updatePage("p1", { baseContent: "first", content: "second" });
  await act(() => result.current.flushPage("p1"));

  expect(updatePage).toHaveBeenCalledWith("p1", { baseContent: "stored", content: "second" });
});

it("flushing a page with nothing waiting settles only after the write already queued for it lands", async () => {
  const adapter = {} as unknown as StorageAdapter;
  const { result } = renderHook(() => usePageWriteQueue({ adapter, emit: vi.fn(), mirror }));
  let landWrite: () => void = () => {};
  let isFlushed = false;

  void result.current.enqueue(
    "p1",
    () =>
      new Promise<void>((resolve) => {
        landWrite = resolve;
      })
  );
  const flushed = result.current.flushPage("p1").then(() => {
    isFlushed = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(isFlushed).toBe(false);

  landWrite();
  await flushed;

  expect(isFlushed).toBe(true);
});

it("a save the database merged with a newer body says what was typed and what was saved", async () => {
  const updatePage = vi.fn((id: string) => Promise.resolve({ content: "merged", id }));
  const adapter = { updatePage } as unknown as StorageAdapter;
  const emit = vi.fn();
  const { result } = renderHook(() => usePageWriteQueue({ adapter, emit, mirror }));

  result.current.updatePage("p1", { baseContent: "loaded", content: "typed" });
  await act(() => result.current.flushPage("p1"));

  expect(emit).toHaveBeenCalledWith("page:merged", {
    page: { content: "merged", id: "p1" },
    typed: "typed",
  });
});

it("writes an edit still waiting on its debounce when the queue goes away", async () => {
  vi.useFakeTimers();
  const updatePage = vi.fn((id: string) => Promise.resolve({ id }));
  const adapter = { updatePage } as unknown as StorageAdapter;
  const hook = renderHook(() => usePageWriteQueue({ adapter, emit: vi.fn(), mirror }));

  hook.result.current.updatePage("p1", { title: "Renamed" });
  hook.unmount();
  await vi.advanceTimersByTimeAsync(0);

  expect(updatePage).toHaveBeenCalledWith("p1", { title: "Renamed" });
});

it("writes it once, not again when its timer would have fired", async () => {
  vi.useFakeTimers();
  const updatePage = vi.fn((id: string) => Promise.resolve({ id }));
  const adapter = { updatePage } as unknown as StorageAdapter;
  const hook = renderHook(() => usePageWriteQueue({ adapter, emit: vi.fn(), mirror }));

  hook.result.current.updatePage("p1", { title: "Renamed" });
  hook.unmount();
  await vi.advanceTimersByTimeAsync(5_000);

  expect(updatePage).toHaveBeenCalledTimes(1);
});

interface Saved {
  id: string;
  patch: PageUpdate;
}

/** An adapter whose first `failures` saves fail, recording every save asked of it. */
function failingAdapter(failures: number) {
  const saves: Saved[] = [];
  const updatePage = (id: string, patch: PageUpdate) => {
    saves.push({ id, patch });
    return saves.length <= failures
      ? Promise.reject(new StorageError("Db", "disk full"))
      : Promise.resolve({ id, ...patch });
  };
  return { adapter: { updatePage } as unknown as StorageAdapter, saves };
}

it("a title that failed to save goes out again when its field is left", async () => {
  const { adapter, saves } = failingAdapter(1);
  const { result } = renderHook(() => usePageWriteQueue({ adapter, emit: vi.fn(), mirror }));
  result.current.updatePage("p1", { title: "Renamed" });
  await act(() => result.current.flushPage("p1").catch(() => undefined));
  expect(result.current.hasUnsavedText("p1")).toBe(true);
  expect(result.current.pageErrors.has("p1")).toBe(true);

  await act(() => result.current.flushPage("p1"));

  expect(saves.map((s) => s.patch)).toEqual([{ title: "Renamed" }, { title: "Renamed" }]);
  expect(result.current.hasUnsavedText("p1")).toBe(false);
  expect(result.current.pageErrors.has("p1")).toBe(false);
});

it("typing after a body that failed to save is saved over the body stored, not the one that failed", async () => {
  const { adapter, saves } = failingAdapter(1);
  const { result } = renderHook(() => usePageWriteQueue({ adapter, emit: vi.fn(), mirror }));
  result.current.updatePage("p1", { baseContent: "stored", content: "first" });
  await act(() => result.current.flushPage("p1").catch(() => undefined));

  result.current.updatePage("p1", { baseContent: "first", content: "first second" });
  await act(() => result.current.flushPage("p1"));

  expect(saves[1]?.patch).toEqual({ baseContent: "stored", content: "first second" });
});

it("a tick isn't held up by words that can't be saved", async () => {
  const { adapter, saves } = failingAdapter(1);
  const { result } = renderHook(() => usePageWriteQueue({ adapter, emit: vi.fn(), mirror }));
  result.current.updatePage("p1", { title: "Renamed" });
  await act(() => result.current.flushPage("p1").catch(() => undefined));

  await act(async () => {
    result.current.updatePage("p1", { status: "done" });
    await Promise.resolve();
  });

  expect(saves[1]?.patch).toEqual({ status: "done" });
  expect(result.current.hasUnsavedText("p1")).toBe(true);
});

it("words that failed to save go out once more as the window closes", async () => {
  const { adapter, saves } = failingAdapter(1);
  const { result } = renderHook(() => usePageWriteQueue({ adapter, emit: vi.fn(), mirror }));
  result.current.updatePage("p1", { title: "Renamed" });
  await act(() => result.current.flushPage("p1").catch(() => undefined));

  await act(() => flushPendingWrites());

  expect(saves.map((s) => s.patch)).toEqual([{ title: "Renamed" }, { title: "Renamed" }]);
});

/** An adapter holding page p1 in the trash, or nowhere once it was deleted for good. */
function trashedPageAdapter({ folderIds = ["f1"], isDeletedForGood = false } = {}) {
  const page = { content: "stored", folderId: "f1" as string | null, id: "p1", title: "Groceries" };
  let isTrashed = true;
  const adapter = {
    listFolders: () => Promise.resolve(folderIds.map((id) => ({ id }))),
    restorePage: () => {
      if (!isDeletedForGood) isTrashed = false;
      return Promise.resolve();
    },
    updatePage: (_id: string, patch: PageUpdate) => {
      if (isTrashed) return Promise.reject(new StorageError("NotFound", "page p1"));
      const { baseContent: _base, ...fields } = patch;
      Object.assign(page, fields);
      return Promise.resolve({ ...page });
    },
  };
  return { adapter: adapter as unknown as StorageAdapter, isTrashed: () => isTrashed, page };
}

function collectNotices(): string[] {
  const notices: string[] = [];
  stopNotices = subscribeNotices((label) => notices.push(label));
  return notices;
}

let stopNotices = () => {};
afterEach(() => stopNotices());

it("words typed on a page trashed meanwhile bring it back with them, and say so", async () => {
  const { adapter, isTrashed, page } = trashedPageAdapter();
  const notices = collectNotices();
  const { result } = renderHook(() => usePageWriteQueue({ adapter, emit: vi.fn(), mirror }));

  result.current.updatePage("p1", { baseContent: "stored", content: "stored and milk" });
  await act(() => result.current.flushPage("p1"));

  expect(isTrashed()).toBe(false);
  expect(page).toMatchObject({ content: "stored and milk", folderId: "f1" });
  expect(notices).toEqual([
    "“Groceries” was deleted while you were typing in it, so Pikos brought it back.",
  ]);
});

it("a page brought back after its folder went lands in the Inbox", async () => {
  const { adapter, page } = trashedPageAdapter({ folderIds: [] });
  const { result } = renderHook(() => usePageWriteQueue({ adapter, emit: vi.fn(), mirror }));

  result.current.updatePage("p1", { title: "Shopping" });
  await act(() => result.current.flushPage("p1"));

  expect(page).toMatchObject({ folderId: null, title: "Shopping" });
});

it("words typed on a page deleted for good are named as not saved", async () => {
  const { adapter } = trashedPageAdapter({ isDeletedForGood: true });
  const notices = collectNotices();
  const { result } = renderHook(() => usePageWriteQueue({ adapter, emit: vi.fn(), mirror }));

  result.current.updatePage("p1", { title: "Shopping" });
  await act(() => result.current.flushPage("p1"));

  expect(notices).toEqual([
    "The page you were typing in was deleted for good, so your last changes weren’t saved.",
  ]);
  expect(result.current.hasUnsavedText("p1")).toBe(false);
});

it("an edit with nothing typed leaves a trashed page in the trash", async () => {
  const { adapter, isTrashed } = trashedPageAdapter();
  const { result } = renderHook(() => usePageWriteQueue({ adapter, emit: vi.fn(), mirror }));

  result.current.updatePage("p1", { priority: 1 });
  await act(() => result.current.flushPage("p1"));

  expect(isTrashed()).toBe(true);
});
