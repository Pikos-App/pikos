// Shared by every surface that shows a shortcut, the keycap, the palette, tooltips and Settings, so
// one combo never reads two ways.

import { IS_MACOS } from "@/shared/constants/platform";

const MOD = IS_MACOS ? "⌘" : "Ctrl";
const CTRL = IS_MACOS ? "⌃" : "Ctrl";
const SHIFT = IS_MACOS ? "⇧" : "Shift";
const ALT = IS_MACOS ? "⌥" : "Alt";
const BACKSPACE = IS_MACOS ? "⌫" : "Backspace";
const DELETE = IS_MACOS ? "⌦" : "Del";

/** Where each modifier sits: the Mac writes them ⌃⌥⇧⌘, so ⌘⇧E reads ⇧⌘E in every menu. Elsewhere
 *  Mod is Ctrl, which puts it first, as Ctrl+Alt+Shift. */
const MODIFIER_RANK: Record<string, number> = {
  alt: 1,
  control: 0,
  ctrl: 0,
  mod: IS_MACOS ? 3 : 0,
  option: 1,
  shift: 2,
};

function glyph(part: string): string {
  switch (part.toLowerCase()) {
    case "mod":
      return MOD;
    case "ctrl":
    case "control":
      return CTRL;
    case "shift":
      return SHIFT;
    case "alt":
    case "option":
      return ALT;
    case "enter":
      return "↵";
    case "tab":
      return "⇥";
    case "arrowup":
      return "↑";
    case "arrowdown":
      return "↓";
    case "arrowleft":
      return "←";
    case "arrowright":
      return "→";
    case "space":
      return "Space";
    case "escape":
      return "Esc";
    case "backspace":
      return BACKSPACE;
    case "delete":
      return DELETE;
    default:
      return part.toUpperCase();
  }
}

/** One token per key, modifiers first in the platform's order, the keys after them as written. */
export function formatCombo(combo: string): string[] {
  const rank = (part: string) => MODIFIER_RANK[part.toLowerCase()] ?? Number.POSITIVE_INFINITY;

  return combo
    .split("+")
    .map((part) => part.trim())
    .sort((a, b) => rank(a) - rank(b))
    .map(glyph);
}

/** The combo as one keycap reads it: "⇧⌘E" on the Mac, "Ctrl+Shift+E" elsewhere. */
export function comboLabel(combo: string): string {
  return formatCombo(combo).join(IS_MACOS ? "" : "+");
}
