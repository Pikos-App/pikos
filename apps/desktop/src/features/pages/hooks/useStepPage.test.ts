import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CachedView } from "@/shared/viewCache/useCachedView";

import { stepPlacement, useStepPage } from "./useStepPage";

const movePages = vi.fn();
const ui = { activeViewId: "folder-1" };
let sortMode = "manual";

vi.mock("@/shared/context/PagesContext", () => ({ usePages: () => ({ movePages }) }));
vi.mock("@/shared/context/UIContext", () => ({ useUI: () => ui }));
vi.mock("./useActiveSortMode", () => ({ useActiveSortMode: () => sortMode }));

beforeEach(() => {
  movePages.mockReset();
  ui.activeViewId = "folder-1";
  sortMode = "manual";
});

function list(ids: string[]) {
  return { ids, place: vi.fn() } as unknown as CachedView & { place: ReturnType<typeof vi.fn> };
}

describe("useStepPage", () => {
  it("moves a page in a manual list in place and in the store", () => {
    const cached = list(["a", "b", "c"]);
    const { result } = renderHook(() => useStepPage(cached));

    expect(result.current.canStep("b", -1)).toBe(true);
    result.current.stepPage("b", -1);

    expect(cached.place).toHaveBeenCalledWith(["b"], { after: null, before: "a" });
    expect(movePages).toHaveBeenCalledWith(["b"], { after: null, before: "a" });
  });

  it("does nothing at the end of the list", () => {
    const cached = list(["a", "b"]);
    const { result } = renderHook(() => useStepPage(cached));

    expect(result.current.canStep("b", 1)).toBe(false);
    result.current.stepPage("b", 1);

    expect(cached.place).not.toHaveBeenCalled();
    expect(movePages).not.toHaveBeenCalled();
  });

  it("offers no move in a sorted list, a date-grouped view, or before the list has loaded", () => {
    sortMode = "title";
    const sorted = list(["a", "b"]);
    expect(renderHook(() => useStepPage(sorted)).result.current.canStep("b", -1)).toBe(false);

    sortMode = "manual";
    ui.activeViewId = "today";
    expect(renderHook(() => useStepPage(list(["a", "b"]))).result.current.canStep("b", -1)).toBe(
      false
    );

    ui.activeViewId = "folder-1";
    const { result } = renderHook(() => useStepPage(null));
    expect(result.current.canStep("b", -1)).toBe(false);
    result.current.stepPage("b", -1);
    expect(movePages).not.toHaveBeenCalled();
  });
});

describe("stepPlacement", () => {
  const ids = ["a", "b", "c", "d"];

  it("lands a page moved up between the two pages above it", () => {
    expect(stepPlacement(ids, "c", -1)).toEqual({ after: "a", before: "b" });
  });

  it("lands a page moved down between the two pages below it", () => {
    expect(stepPlacement(ids, "b", 1)).toEqual({ after: "c", before: "d" });
  });

  it("moves to either end of the list", () => {
    expect(stepPlacement(ids, "b", -1)).toEqual({ after: null, before: "a" });
    expect(stepPlacement(ids, "c", 1)).toEqual({ after: "d", before: null });
  });

  it("refuses to move past either end, or a page the list doesn't hold", () => {
    expect(stepPlacement(ids, "a", -1)).toBeNull();
    expect(stepPlacement(ids, "d", 1)).toBeNull();
    expect(stepPlacement(ids, "z", 1)).toBeNull();
  });
});
