import { listen } from "@tauri-apps/api/event";
import { getHours, getMinutes } from "date-fns";
import { useEffect, useRef } from "react";

import { useCalendarDate } from "@/shared/context/CalendarDateContext";
import { usePages } from "@/shared/context/PagesContext";
import { useUI } from "@/shared/context/UIContext";
import { createLogger } from "@/shared/logger";
import { getPlatform } from "@/shared/platform";

import { type DeepLinkAction, parseDeepLink } from "./parseDeepLink";

const log = createLogger("deep-link");

const DEEP_LINK_EVENT = "pikos://open-url";

export function useDeepLinkRouter() {
  const { folders } = usePages();
  const ui: Targets = { ...useUI(), ...useCalendarDate(), folders };

  // A ref, so the listener subscription stays mounted instead of being torn down each render.
  const uiRef = useRef(ui);
  useEffect(() => {
    uiRef.current = ui;
  });

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;

    listen<string>(DEEP_LINK_EVENT, (event) => {
      const action = parseDeepLink(event.payload);
      if (!action) {
        log.warn("ignored unparseable deep link");
        return;
      }
      dispatch(uiRef.current, action);
    })
      .then((un) => {
        if (cancelled) {
          un();
          return;
        }
        unlisten = un;
        // After the subscription, never before: a held link or click emits immediately.
        void getPlatform()
          .replayHeldOpens()
          .catch((err: unknown) => {
            log.error("failed to replay held links and notification clicks", err);
          });
      })
      .catch((err: unknown) => {
        log.error("failed to subscribe to deep-link events", err);
      });

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
}

type Targets = ReturnType<typeof useUI> &
  ReturnType<typeof useCalendarDate> &
  Pick<ReturnType<typeof usePages>, "folders">;

function dispatch(ui: Targets, action: DeepLinkAction) {
  switch (action.type) {
    case "page":
      ui.openPage(action.pageId);
      return;
    case "view":
      ui.setActiveViewId(action.viewId);
      return;
    case "folder": {
      const isGone = !ui.folders.some((folder) => folder.id === action.folderId);
      if (isGone) log.warn(`opened the Inbox: no folder ${action.folderId} for a link`);

      ui.setActiveViewId(isGone ? "inbox" : action.folderId);
      return;
    }
    case "calendar": {
      // Notification click: the launch view, Today beside today's calendar, with the open page kept
      // for the calendar's Back button. Close Settings first (a reminder can fire while it is open)
      // and scroll an hour above "now" so the now-line has context above it.
      const now = new Date();
      ui.setSettingsOpen(false);
      ui.setActiveViewId("today");
      ui.setReferenceDate(now);
      ui.requestCalendarScroll(Math.max(0, getHours(now) + getMinutes(now) / 60 - 1));
      ui.setRightPanel("calendar");
      return;
    }
    case "quick-add":
      ui.setOpenDialog("quick-add", action.prefill);
      return;
    case "search":
      ui.setOpenDialog("search", action.prefill);
      return;
  }
}
