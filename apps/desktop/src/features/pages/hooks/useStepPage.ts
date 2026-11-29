import type { Placement } from "@pikos/core";
import { isDateGroupedView } from "@pikos/core";

import { usePages } from "@/shared/context/PagesContext";
import { useUI } from "@/shared/context/UIContext";
import type { CachedView } from "@/shared/viewCache/useCachedView";

import { useActiveSortMode } from "./useActiveSortMode";

export type Step = -1 | 1;

/**
 * Where a page lands one row up or down, named by the pages it lands between, as a drop names
 * them, so the move holds when the list is only partly loaded. Null at either end of the list.
 */
export function stepPlacement(ids: string[], pageId: string, step: Step): Placement | null {
  const index = ids.indexOf(pageId);
  const target = index + step;
  const isOffTheList = index === -1 || target < 0 || target >= ids.length;
  if (isOffTheList) return null;

  return step === -1
    ? { after: ids[target - 1] ?? null, before: ids[target] ?? null }
    : { after: ids[target] ?? null, before: ids[target + 1] ?? null };
}

/** Move Up and Move Down, the menu and keyboard way to do what dragging a row in a manual list does. */
export function useStepPage(cached: CachedView | null) {
  const { movePages } = usePages();
  const { activeViewId } = useUI();
  const sortMode = useActiveSortMode();
  const isManualList = sortMode === "manual" && !isDateGroupedView(activeViewId);

  function placementFor(pageId: string, step: Step): Placement | null {
    if (!cached || !isManualList) return null;

    return stepPlacement(cached.ids, pageId, step);
  }

  function stepPage(pageId: string, step: Step) {
    const place = placementFor(pageId, step);
    if (!cached || !place) return;

    cached.place([pageId], place);
    void movePages([pageId], place);
  }

  return {
    canStep: (pageId: string, step: Step) => placementFor(pageId, step) !== null,
    stepPage,
  };
}
