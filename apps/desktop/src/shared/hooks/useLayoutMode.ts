import { getLayoutMode, type LayoutMode } from "@pikos/core";

import { useInterfaceSettings } from "@/shared/context/InterfaceSettingsContext";
import { useWindowWidth } from "@/shared/hooks/useWindowWidth";

/**
 * The layout the window gets: which panes fold away, and how many days the calendar can show.
 *
 * The window is judged at its width in 100% interface text, since the breakpoints were set for
 * panels at 100% and the sidebar and page list grow with the text while the page and calendar take
 * what is left. Judged on the raw width, 200% text kept both panes open and squeezed the calendar
 * under its minimum.
 */
export function useLayoutMode(): LayoutMode {
  const { textScale } = useInterfaceSettings();
  const widthAtBaseText = useWindowWidth() / textScale;

  return getLayoutMode(widthAtBaseText);
}
