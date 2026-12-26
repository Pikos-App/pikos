import { shouldHideSidebar, shouldOverlayPageList } from "@pikos/core";

import { useUI } from "@/shared/context/UIContext";
import { useLayoutMode } from "@/shared/hooks/useLayoutMode";

/** The leftmost pane on screen, whose header row carries the toggle's button. */
type LeftNavToggleHost = "pageList" | "rightPanel" | "sidebar";

interface LeftNavToggle {
  host: LeftNavToggleHost;
  isOpen: boolean;
  toggle: () => void;
}

/**
 * Unified toggle for the left nav. At xl/lg, `sidebarCollapsed` hides the folder sidebar and page list;
 * at md the sidebar is force-hidden, so it only affects the page list; at sm the page list is an
 * overlay drawer controlled by `pageListDrawerOpen`.
 */
export function useLeftNavToggle(): LeftNavToggle {
  const {
    focusZen,
    pageListDrawerOpen,
    setFocusZen,
    setPageListDrawerOpen,
    setSidebarCollapsed,
    sidebarCollapsed,
  } = useUI();
  const mode = useLayoutMode();

  if (shouldOverlayPageList(mode)) {
    return {
      host: pageListDrawerOpen ? "pageList" : "rightPanel",
      isOpen: pageListDrawerOpen,
      toggle: () => setPageListDrawerOpen(!pageListDrawerOpen),
    };
  }

  const hidden = sidebarCollapsed || focusZen;
  const sidebarForcedHidden = shouldHideSidebar(mode);
  let host: LeftNavToggleHost = "sidebar";
  if (hidden) host = "rightPanel";
  else if (sidebarForcedHidden) host = "pageList";

  return {
    host,
    isOpen: !hidden,
    toggle: () => {
      setFocusZen(false);
      setSidebarCollapsed(!hidden);
    },
  };
}
