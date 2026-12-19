// Independent from activePageId so cmd/shift-click selection coexists with the open page.

import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

import { computeRangeSelection } from "./selectionUtils";
import { useUI } from "./UIContext";
import { useViewCacheController, useWorkspace } from "./WorkspaceContext";

export interface SelectionContextValue {
  selectedPageIds: ReadonlySet<string>;
  togglePageSelection: (pageId: string) => void;
  /** Select a range from the last-clicked anchor to targetId in the order given, as Finder does.
   *  `fallbackAnchor` is used only when nothing has been clicked since the view opened. */
  setRangeSelection: (visibleIds: string[], targetId: string, fallbackAnchor?: string) => void;
  selectAll: (visibleIds: string[]) => void;
  clearSelection: () => void;
  selectionAnchorId: string | null;
  setSelectionAnchorId: (id: string | null) => void;
}

/** Drop `ids` from a selection, and its anchor if that's among them. */
function without(selection: ReadonlySet<string>, ids: ReadonlySet<string>): ReadonlySet<string> {
  return [...selection].some((id) => ids.has(id))
    ? new Set([...selection].filter((id) => !ids.has(id)))
    : selection;
}

const SelectionContext = createContext<SelectionContextValue | null>(null);

export function SelectionProvider({ children }: { children: ReactNode }) {
  const { activePageId, activeViewId } = useUI();
  const [selectedPageIds, setSelectedPageIds] = useState<ReadonlySet<string>>(new Set());
  const [selectionAnchorId, setSelectionAnchorId] = useState<string | null>(null);
  const viewCache = useViewCacheController();
  const { on } = useWorkspace();

  // A refresh that takes rows out of the list on screen takes them out of the selection too.
  useEffect(() => {
    return viewCache?.onLeft((left) => {
      setSelectedPageIds((prev) => without(prev, left));
      setSelectionAnchorId((prev) => (prev && left.has(prev) ? null : prev));
    });
  }, [viewCache]);

  useEffect(() => {
    return on("page:replaced", ({ from, to }) => {
      setSelectedPageIds((prev) =>
        prev.has(from) ? new Set([...prev].map((id) => (id === from ? to : id))) : prev
      );
      setSelectionAnchorId((prev) => (prev === from ? to : prev));
    });
  }, []);

  // Reset when the active view changes. setState-during-render is React's pattern for adjusting
  // state on a prop change; a wrapper around setActiveViewId would couple the two contexts.
  const [prevActiveViewId, setPrevActiveViewId] = useState(activeViewId);
  if (prevActiveViewId !== activeViewId) {
    setPrevActiveViewId(activeViewId);
    setSelectedPageIds(new Set());
    setSelectionAnchorId(null);
  }

  // Opening a page by any route, arrows included, moves the Shift-click anchor to it, as in Finder.
  const [prevActivePageId, setPrevActivePageId] = useState(activePageId);
  if (prevActivePageId !== activePageId) {
    setPrevActivePageId(activePageId);
    if (activePageId) setSelectionAnchorId(activePageId);
  }

  function togglePageSelection(pageId: string) {
    setSelectedPageIds((prev) => {
      const next = new Set(prev);
      if (next.size === 0 && activePageId && activePageId !== pageId) {
        next.add(activePageId);
      }
      if (next.has(pageId)) next.delete(pageId);
      else next.add(pageId);
      return next;
    });
    setSelectionAnchorId(pageId);
  }

  function setRangeSelection(visibleIds: string[], targetId: string, fallbackAnchor?: string) {
    const anchor = selectionAnchorId ?? fallbackAnchor;
    if (!anchor) {
      setSelectedPageIds(new Set([targetId]));
      setSelectionAnchorId(targetId);
      return;
    }
    setSelectedPageIds(computeRangeSelection(visibleIds, anchor, targetId));
  }

  function selectAll(visibleIds: string[]) {
    setSelectedPageIds(new Set(visibleIds));
  }

  function clearSelection() {
    setSelectedPageIds(new Set());
    setSelectionAnchorId(null);
  }

  const value: SelectionContextValue = {
    clearSelection,
    selectAll,
    selectedPageIds,
    selectionAnchorId,
    setRangeSelection,
    setSelectionAnchorId,
    togglePageSelection,
  };

  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSelection(): SelectionContextValue {
  const ctx = useContext(SelectionContext);
  if (!ctx) throw new Error("useSelection must be used within <SelectionProvider>");
  return ctx;
}
