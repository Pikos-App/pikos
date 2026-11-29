import { IS_MACOS, IS_TAURI } from "@/shared/constants/platform";
import { useIsFullscreen } from "@/shared/hooks/useIsFullscreen";

/**
 * The panes' top row, which is the Mac's title bar. `tauri.conf.json`'s `trafficLightPosition` y
 * of 28 centres the window buttons on this 52px row: Tauri makes y plus the 14pt buttons the title
 * bar's height, and macOS sits the buttons 9pt above its foot, so their centre lands at y - 2.
 */
export const TITLE_BAR_ROW = "h-[52px]";

/** Clears macOS's close, minimise and zoom buttons. Only the leftmost pane's header takes it. */
export const WINDOW_BUTTONS_INSET = "pl-[80px]";

/**
 * True while macOS draws its window buttons over the panes' top row, so the panes' headers are
 * the title bar: they drag the window and the leftmost one clears the buttons. Full screen hides
 * the buttons.
 */
export function useWindowButtonsOverlay(): boolean {
  const isFullscreen = useIsFullscreen();

  return IS_MACOS && IS_TAURI && !isFullscreen;
}
