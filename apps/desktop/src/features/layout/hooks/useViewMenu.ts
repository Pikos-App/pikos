import { useEffect, useRef } from "react";

import { useUI } from "@/shared/context/UIContext";
import { createLogger } from "@/shared/logger";
import { registerScreenMenu } from "@/shared/menu/screenMenu";
import { getPlatform } from "@/shared/platform";

import { useLeftNavToggle } from "./useLeftNavToggle";

const log = createLogger("viewMenu");

/** Keeps the menu bar's sidebar and calendar items named for what a click will do now, and has the
 *  sidebar item run the same toggle as its key, so its name and its effect read the same state. */
export function useViewMenu() {
  const { rightPanel } = useUI();
  const leftNav = useLeftNavToggle();
  const toggleRef = useRef(leftNav.toggle);

  useEffect(() => {
    toggleRef.current = leftNav.toggle;
  });

  useEffect(() => registerScreenMenu("toggle_sidebar", () => toggleRef.current()), []);

  const calendarShown = rightPanel === "calendar";
  useEffect(() => {
    getPlatform()
      .setViewMenuTitles({ calendarShown, sidebarShown: leftNav.isOpen })
      .catch((error: unknown) => log.error("could not rename the View menu's pane items", error));
  }, [calendarShown, leftNav.isOpen]);
}
