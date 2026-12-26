import {
  closestCenter,
  type CollisionDetection,
  DndContext,
  DragOverlay,
  pointerWithin,
} from "@dnd-kit/core";
import { shouldHideSidebar, shouldOverlayPageList } from "@pikos/core";
import { MOTION } from "@pikos/ui";
import { AnimatePresence, motion } from "framer-motion";

import { cn } from "@/lib/utils";
import { FLOATING_CLASS, FLOATING_SHADOW_CLASS } from "@/shared/components/floatingPanel";
import { FolderSwatch } from "@/shared/components/FolderSwatch";
import { IS_MACOS } from "@/shared/constants/platform";
import { STORAGE_KEYS } from "@/shared/constants/storage";
import { useCalendarDnD } from "@/shared/context/CalendarDnDContext";
import { useInterfaceSettings } from "@/shared/context/InterfaceSettingsContext";
import { useSelection } from "@/shared/context/SelectionContext";
import { useUI } from "@/shared/context/UIContext";
import { useIsFullscreen } from "@/shared/hooks/useIsFullscreen";
import { useLayoutMode } from "@/shared/hooks/useLayoutMode";
import { SIDEBAR_PANEL } from "@/shared/hooks/useSidebarWidth";
import { useWindowWidth } from "@/shared/hooks/useWindowWidth";
import { tween } from "@/shared/motion/tween";

import { besideCursor } from "../besideCursor";
import { usePanelResize } from "../hooks/usePanelResize";
import { PANEL_SPRING, usePanelWidthMotion } from "../hooks/usePanelWidthMotion";
import { useThreePanelDnD } from "../hooks/useThreePanelDnD";
import { EditorPanel } from "./EditorPanel";
import { MiddlePanel } from "./MiddlePanel";
import { Sidebar } from "./Sidebar";
import { TitleBar } from "./TitleBar";

const MID_PANEL = { defaultWidth: 280, max: 480, min: 240 };

/**
 * What the calendar keeps whatever the two panels do, in screen px.
 *
 * Unscaled, unlike the panels: an hour column stays readable narrow, where a panel's text does
 * not. Scaling it too would leave nothing to drag into at the largest text size, where the two
 * panels' minimums are wider than half the window and both dividers would be inert.
 */
const CALENDAR_MIN_WIDTH = 320;

export function ThreePanelLayout() {
  const { focusZen, pageListDrawerOpen, setPageListDrawerOpen, settingsOpen, sidebarCollapsed } =
    useUI();
  const leftHidden = sidebarCollapsed || focusZen;
  const { clearSelection, selectedPageIds } = useSelection();
  const { isDraggingOverCalendar } = useCalendarDnD();
  const isFullscreen = useIsFullscreen();
  const layoutMode = useLayoutMode();
  const windowWidth = useWindowWidth();
  const { textScale } = useInterfaceSettings();
  const hideSidebar = shouldHideSidebar(layoutMode);
  const pageListOverlay = shouldOverlayPageList(layoutMode);

  // Custom collision: check what's under the pointer, then pick the closest center among those, so
  // folder droppables don't activate while the cursor is in the page list panel. Over the calendar,
  // suppress all collisions so page items don't shift.
  const collisionDetection: CollisionDetection = isDraggingOverCalendar
    ? () => []
    : (args) => {
        const pointerHits = pointerWithin(args);
        if (pointerHits.length === 0) return [];
        return closestCenter({
          ...args,
          droppableContainers: args.droppableContainers.filter((c) =>
            pointerHits.some((h) => h.id === c.id)
          ),
        });
      };

  // The sidebar is measured first, so it leaves the page list a minimum rather
  // than the page list's actual width; the page list then takes what is left.
  const left = usePanelResize({
    ...SIDEBAR_PANEL,
    ceiling: windowWidth - CALENDAR_MIN_WIDTH - MID_PANEL.min * textScale,
    storageKey: STORAGE_KEYS.leftPanelWidth,
  });
  const leftOccupies = leftHidden || hideSidebar ? 0 : left.width;
  const mid = usePanelResize({
    ...MID_PANEL,
    ceiling: windowWidth - CALENDAR_MIN_WIDTH - leftOccupies,
    storageKey: STORAGE_KEYS.midPanelWidth,
  });
  const leftWidth = usePanelWidthMotion(left.width, leftHidden || hideSidebar);
  const midWidth = usePanelWidthMotion(mid.width, leftHidden);
  const {
    activeFolderData,
    activePageData,
    draggedPageCount,
    handleDragCancel,
    handleDragEnd,
    handleDragStart,
    sensors,
  } = useThreePanelDnD();

  return (
    <DndContext
      collisionDetection={collisionDetection}
      onDragCancel={handleDragCancel}
      onDragEnd={handleDragEnd}
      onDragStart={handleDragStart}
      sensors={sensors}
    >
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- outside-click dismiss of multi-selection; the equivalent keyboard path is Escape */}
      <div
        aria-label="Workspace"
        className={cn(
          "flex h-screen flex-col bg-background text-foreground",
          (activePageData ?? activeFolderData) && "select-none"
        )}
        onMouseDown={(e) => {
          // React bubbles a press in a portaled menu up to here, so a page's own
          // context menu read as an outside click and dropped the selection it acts on.
          const target = e.target as HTMLElement;
          if (!e.currentTarget.contains(target)) return;
          if (selectedPageIds.size > 0 && !target.closest("[data-page-item]")) {
            clearSelection();
          }
        }}
        role="main"
      >
        {!isFullscreen && !IS_MACOS && <TitleBar />}
        {/* Settings covers the panels without being a dialog, so this keeps Tab inside it. The
            title bar stays live for its window buttons. */}
        <div className="relative flex min-h-0 flex-1" inert={settingsOpen}>
          <motion.div
            animate={{ opacity: leftHidden || hideSidebar ? 0 : 1 }}
            className={cn(
              "h-full shrink-0 overflow-hidden",
              leftHidden || hideSidebar ? "pointer-events-none" : "pointer-events-auto"
            )}
            // A collapsed panel is zero-width, not unmounted, and its contents overflow rather than clip, so
            // without this the sidebar keeps Tab focus and stays in the accessibility tree.
            inert={leftHidden || hideSidebar}
            style={{ width: leftWidth }}
            transition={PANEL_SPRING}
          >
            <Sidebar onResizeStart={left.onResizeStart} width={left.width} />
          </motion.div>

          {!pageListOverlay && (
            <motion.div
              animate={{ opacity: leftHidden ? 0 : 1 }}
              className={cn(
                "h-full shrink-0 overflow-hidden",
                leftHidden ? "pointer-events-none" : "pointer-events-auto"
              )}
              inert={leftHidden}
              style={{ width: midWidth }}
              transition={PANEL_SPRING}
            >
              <MiddlePanel onResizeStart={mid.onResizeStart} width={mid.width} />
            </motion.div>
          )}

          <EditorPanel />

          {/* Unmounted with the narrow layout, so a widened window doesn't slide the drawer out while
              the inline list is already up: two lists would both answer the keys. */}
          {pageListOverlay && (
            <AnimatePresence>
              {pageListDrawerOpen && (
                <>
                  <motion.div
                    animate={{ opacity: 1 }}
                    aria-hidden
                    className="absolute inset-0 z-40 bg-background/60"
                    exit={{ opacity: 0 }}
                    initial={{ opacity: 0 }}
                    onClick={() => setPageListDrawerOpen(false)}
                    transition={tween(MOTION.slow)}
                  />
                  <motion.div
                    animate={{ x: 0 }}
                    className="absolute inset-y-0 left-0 z-50 w-[280px] shadow-(--shadow-app-lg)"
                    exit={{ x: "-100%" }}
                    initial={{ x: "-100%" }}
                    transition={PANEL_SPRING}
                  >
                    <MiddlePanel onResizeStart={mid.onResizeStart} width={280} />
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          )}
        </div>
      </div>

      <DragOverlay dropAnimation={null} modifiers={activePageData ? [besideCursor] : []}>
        {activePageData && !isDraggingOverCalendar ? (
          <div
            // The shadow sits on its own layer so the lift can fade it in.
            className={cn(
              "animate-lift relative flex origin-top-left cursor-grabbing items-center gap-2 px-2 py-1.5 text-sm font-medium",
              FLOATING_CLASS,
              "shadow-none"
            )}
            data-testid="page-drag-ghost"
          >
            <span
              aria-hidden
              className={cn(
                "animate-shadow-in pointer-events-none absolute inset-0 rounded-[inherit]",
                FLOATING_SHADOW_CLASS
              )}
            />
            {activePageData.title || "Untitled"}
            {draggedPageCount > 1 && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground">
                {draggedPageCount}
              </span>
            )}
          </div>
        ) : activeFolderData ? (
          <div
            className={cn(
              "flex cursor-grabbing items-center gap-2 px-2 py-1.5 text-sm opacity-50",
              FLOATING_CLASS
            )}
          >
            <FolderSwatch color={activeFolderData.color} />
            {activeFolderData.name}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
