import { useEffect, useRef } from "react";

import { useUI } from "@/shared/context/UIContext";
import { createLogger } from "@/shared/logger";
import { registerScreenMenu } from "@/shared/menu/screenMenu";
import { getPlatform } from "@/shared/platform";

import { useLeftNavToggle } from "./useLeftNavToggle";

const log = createLogger("viewMenu");

/** Keeps the menu bar's sidebar and calendar items named for what a click will do now, and has the
 *  sidebar item run the same toggle as its key, so its name and its effect read the same state.
 *  Go to Today shows the calendar first, as the Day, Week and Month View items beside it do. */
export function useViewMenu(goToToday: () => void) {
  const { rightPanel, setRightPanel } = useUI();
  const leftNav = useLeftNavToggle();
  const toggleRef = useRef(leftNav.toggle);
  const showTodayRef = useRef(showToday);

  function showToday() {
    setRightPanel("calendar");
    goToToday();
  }

  useEffect(() => {
    toggleRef.current = leftNav.toggle;
    showTodayRef.current = showToday;
  });

  useEffect(() => registerScreenMenu("toggle_sidebar", () => toggleRef.current()), []);
  useEffect(() => registerScreenMenu("go_to_today", () => showTodayRef.current()), []);

  const calendarShown = rightPanel === "calendar";
  useEffect(() => {
    getPlatform()
      .setViewMenuTitles({ calendarShown, sidebarShown: leftNav.isOpen })
      .catch((error: unknown) => log.error("could not rename the View menu's pane items", error));
  }, [calendarShown, leftNav.isOpen]);
}
