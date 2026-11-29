import { writableFolders } from "@pikos/core";

import { SearchablePopover, SearchablePopoverItem } from "@/shared/components/SearchablePopover";
import { IS_LINUX } from "@/shared/constants/platform";
import { useAppSettings } from "@/shared/context/AppSettingsContext";
import { EDITOR_FONT_SIZES, useEditorSettings } from "@/shared/context/EditorSettingsContext";
import type { EditorFontSize, LineWidth } from "@/shared/context/EditorSettingsContext";
import {
  INTERFACE_TEXT_SCALES,
  type InterfaceTextScale,
  useInterfaceSettings,
} from "@/shared/context/InterfaceSettingsContext";
import type { ListDensity } from "@/shared/context/InterfaceSettingsContext";
import { usePages } from "@/shared/context/PagesContext";
import type { ThemeMode } from "@/shared/context/ThemeContext";
import { useTheme } from "@/shared/context/ThemeContext";

import { SettingChoice } from "./SettingChoice";
import { PickerTrigger } from "./SettingPicker";
import { SettingSelect } from "./SettingSelect";
import { SettingsSection } from "./SettingsSection";

const THEME_OPTIONS: readonly { id: ThemeMode; label: string }[] = [
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
  // "System" hidden on Linux — WebKit2GTK's prefers-color-scheme is unreliable.
  ...(IS_LINUX ? [] : [{ id: "system" as const, label: "System" }]),
];

const LINE_WIDTH_OPTIONS: readonly { id: LineWidth; label: string }[] = [
  { id: "narrow", label: "Narrow" },
  { id: "default", label: "Default" },
  { id: "wide", label: "Wide" },
  { id: "full", label: "Full" },
];

const FONT_SIZE_OPTIONS: readonly { id: EditorFontSize; label: string }[] = EDITOR_FONT_SIZES.map(
  (size) => ({ id: size, label: String(size) })
);

const LIST_DENSITY_OPTIONS: readonly { id: ListDensity; label: string }[] = [
  { id: "compact", label: "Compact" },
  { id: "cozy", label: "Cozy" },
  { id: "spacious", label: "Spacious" },
];

const TEXT_SCALE_OPTIONS: readonly { id: InterfaceTextScale; label: string }[] =
  INTERFACE_TEXT_SCALES.map((scale) => ({ id: scale, label: `${Math.round(scale * 100)}%` }));

export function GeneralSettingsPreferences() {
  const { folders } = usePages();
  const { defaultFolderId, setDefaultFolderId } = useAppSettings();
  const { mode, setTheme } = useTheme();
  const { fontSize, lineWidth, setFontSize, setLineWidth } = useEditorSettings();
  const {
    density: listDensity,
    setDensity: setListDensity,
    setTextScale: setInterfaceTextScale,
    textScale: interfaceTextScale,
  } = useInterfaceSettings();
  const defaultFolderChoices = writableFolders(folders);
  const defaultFolderName =
    defaultFolderChoices.find((f) => f.id === defaultFolderId)?.name ?? "Inbox";

  return (
    <SettingsSection title="Preferences">
      <div className="mb-3 rounded-lg border border-border bg-card px-ui-xl">
        <SettingChoice
          description="Choose how Pikos looks."
          label="Theme"
          onChange={setTheme}
          options={THEME_OPTIONS}
          value={mode}
        />
      </div>
      <div className="mb-3 rounded-lg border border-border bg-card px-ui-xl">
        <SettingSelect
          description="Text size in the sidebar, lists, dialogs and menus."
          label="Interface text size"
          onChange={setInterfaceTextScale}
          options={TEXT_SCALE_OPTIONS}
          value={interfaceTextScale}
        />
        <SettingChoice
          description="How tightly rows pack in the page and folder lists."
          label="List density"
          onChange={setListDensity}
          options={LIST_DENSITY_OPTIONS}
          value={listDensity}
        />
      </div>
      <div className="mb-3 rounded-lg border border-border bg-card px-ui-xl">
        <SettingSelect
          description="Body text size in the editor."
          label="Editor text size"
          onChange={setFontSize}
          options={FONT_SIZE_OPTIONS}
          value={fontSize}
        />
        <SettingChoice
          description="How wide the text area is."
          label="Editor line width"
          onChange={setLineWidth}
          options={LINE_WIDTH_OPTIONS}
          value={lineWidth}
        />
      </div>
      <div className="rounded-lg border border-border bg-card px-ui-xl">
        <div className="flex items-center justify-between py-3">
          <div>
            <p className="text-sm font-medium">Default folder for new pages</p>
            <p className="text-xs text-muted-foreground">
              Where a new page goes when you make it outside a folder or the Inbox, such as from
              Today.
            </p>
          </div>
          <SearchablePopover
            align="end"
            label="Default folder for new pages"
            placeholder="Search folders…"
            trigger={
              <PickerTrigger ariaLabel={`Default folder for new pages: ${defaultFolderName}`}>
                {defaultFolderName}
              </PickerTrigger>
            }
          >
            {({ close }) => (
              <>
                <SearchablePopoverItem
                  onClick={() => {
                    setDefaultFolderId(null);
                    close();
                  }}
                  selected={defaultFolderId === null}
                >
                  Inbox
                </SearchablePopoverItem>
                {defaultFolderChoices.map((f) => (
                  <SearchablePopoverItem
                    key={f.id}
                    onClick={() => {
                      setDefaultFolderId(f.id);
                      close();
                    }}
                    selected={defaultFolderId === f.id}
                  >
                    {f.name}
                  </SearchablePopoverItem>
                ))}
              </>
            )}
          </SearchablePopover>
        </div>
      </div>
    </SettingsSection>
  );
}
