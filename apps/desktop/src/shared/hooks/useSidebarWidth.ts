import { STORAGE_KEYS } from "@/shared/constants/storage";
import { useInterfaceSettings } from "@/shared/context/InterfaceSettingsContext";
import { useLocalStorage } from "@/shared/hooks/useLocalStorage";

/** The sidebar's width at 100% interface text, before the text scale multiplies it. */
export const SIDEBAR_PANEL = { defaultWidth: 220, max: 320, min: 180 } as const;

/** The width the main window's sidebar was last dragged to, for a pane that wears it too. */
export function useSidebarWidth(): number {
  const [storedBaseWidth] = useLocalStorage<number>(
    STORAGE_KEYS.leftPanelWidth,
    SIDEBAR_PANEL.defaultWidth
  );
  const { textScale } = useInterfaceSettings();
  const baseWidth = Math.max(SIDEBAR_PANEL.min, Math.min(SIDEBAR_PANEL.max, storedBaseWidth));

  return Math.round(baseWidth * textScale);
}
