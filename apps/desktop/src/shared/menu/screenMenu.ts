import { createLogger } from "@/shared/logger";
import { getPlatform } from "@/shared/platform";

/** Menu bar items whose work belongs to a screen: the screen registers it while it's mounted, and
 *  an item nothing has registered does nothing. */
export type ScreenMenuId =
  | "go_to_today"
  | "new_folder"
  | "page_complete"
  | "page_focus"
  | "page_move_to_folder"
  | "page_rename"
  | "page_skip"
  | "page_today"
  | "page_tomorrow"
  | "toggle_sidebar";

const log = createLogger("screenMenu");

const handlers = new Map<ScreenMenuId, () => void>();

export function setPageListMenuEnabled(enabled: boolean): void {
  getPlatform()
    .setPageListMenuEnabled(enabled)
    .catch((error: unknown) => log.error("could not dim or restore the Page menu", error));
}

export function registerScreenMenu(id: ScreenMenuId, handler: () => void): () => void {
  handlers.set(id, handler);

  return () => {
    if (handlers.get(id) === handler) handlers.delete(id);
  };
}

export function runScreenMenu(id: ScreenMenuId): void {
  handlers.get(id)?.();
}

export function isScreenMenuId(id: string): id is ScreenMenuId {
  return SCREEN_MENU_IDS.has(id);
}

const SCREEN_MENU_IDS = new Set<string>([
  "go_to_today",
  "new_folder",
  "page_complete",
  "page_focus",
  "page_move_to_folder",
  "page_rename",
  "page_skip",
  "page_today",
  "page_tomorrow",
  "toggle_sidebar",
] satisfies ScreenMenuId[]);
