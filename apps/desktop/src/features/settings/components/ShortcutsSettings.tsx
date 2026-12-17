// Rendered from the keyboard registry: every shortcut registered with a label
// and a group lands here without this file knowing about it. The only entries
// spelled out below are the ones the registry can never see — keys ProseMirror
// and the Quick Add form own, handled inside those components' own keymaps.

import { Keycap } from "@/shared/components/Keycap";
import {
  SettingsCard,
  SettingsGroup,
  SettingsRow,
  SettingsView,
} from "@/shared/components/SettingsGroup";
import { IS_MACOS } from "@/shared/constants/platform";
import type { ShortcutDoc } from "@/shared/keyboard/registry";
import { Keyboard } from "@/shared/keyboard/registry";

/** Section order on the page. Anything in a group not named here follows, in
 *  registration order, so a new group shows up rather than disappearing. */
const GROUP_ORDER = ["Navigation", "Page list", "Editor", "Quick Add", "Calendar"];

/** Bindings registered as a family of near-identical entries, documented once.
 *  They register unlabelled so they stay out of the catalog and the command
 *  palette, where nine rows differing by one digit read as noise. */
const FAMILY_SHORTCUTS: ShortcutDoc[] = [
  { combo: "Mod+1…9", group: "Navigation", label: "Switch to folder by position" },
];

/** Keys owned by the Tiptap editor and the Quick Add form, which never register
 *  with the keyboard registry — their components bind them directly. */
const EXTERNAL_SHORTCUTS: ShortcutDoc[] = [
  { combo: "/", group: "Editor", label: "Slash menu" },
  { combo: "Mod+B", group: "Editor", label: "Bold" },
  { combo: "Mod+I", group: "Editor", label: "Italic" },
  { combo: "Mod+U", group: "Editor", label: "Underline" },
  { combo: "Mod+Shift+S", group: "Editor", label: "Strikethrough" },
  { combo: "Mod+E", group: "Editor", label: "Inline code" },
  { combo: "Tab", group: "Editor", label: "Indent" },
  { combo: "Shift+Tab", group: "Editor", label: "Outdent" },
  { combo: "Enter", group: "Quick Add", label: "Add and close" },
  { combo: "Mod+Enter", group: "Quick Add", label: "Add and stay open" },
  { combo: "Shift+Enter", group: "Quick Add", label: "Add and open the new page" },
];

/** Registry entries plus the externally-owned ones, grouped for display.
 *  Within a group entries sort by label: registration order follows React's
 *  mount order, which is an implementation detail, not a reading order. */
function groupShortcuts(entries: ShortcutDoc[]): { items: ShortcutDoc[]; label: string }[] {
  const byGroup = new Map<string, ShortcutDoc[]>();
  for (const entry of entries) {
    const bucket = byGroup.get(entry.group);
    if (bucket) bucket.push(entry);
    else byGroup.set(entry.group, [entry]);
  }

  const ordered = [
    ...GROUP_ORDER.filter((g) => byGroup.has(g)),
    ...[...byGroup.keys()].filter((g) => !GROUP_ORDER.includes(g)),
  ];

  return ordered.map((label) => ({
    items: [...(byGroup.get(label) ?? [])].sort((a, b) => a.label.localeCompare(b.label)),
    label,
  }));
}

export function ShortcutsSettings() {
  const groups = groupShortcuts([
    ...Keyboard.listShortcutCatalog(),
    ...FAMILY_SHORTCUTS,
    ...EXTERNAL_SHORTCUTS,
  ]);

  return (
    <SettingsView
      intro={
        IS_MACOS ? "⌘ is Cmd, ⇧ is Shift, ⌥ is Option." : "Ctrl replaces Cmd on this platform."
      }
      title="Keyboard shortcuts"
    >
      {groups.map((group) => (
        <SettingsGroup key={group.label} title={group.label}>
          <SettingsCard>
            <ul aria-label={group.label}>
              {group.items.map((item) => (
                <li key={`${item.group}-${item.label}`}>
                  <SettingsRow
                    className="min-h-[calc(32px*var(--ui-text-scale,1))] py-[5px]"
                    label={item.label}
                    labelClassName="font-normal"
                  >
                    <Keycap
                      className="h-[calc(20px*var(--ui-text-scale,1))] px-[6px] text-sm"
                      combo={item.combo}
                    />
                  </SettingsRow>
                </li>
              ))}
            </ul>
          </SettingsCard>
        </SettingsGroup>
      ))}
    </SettingsView>
  );
}
