// The source of truth for every color, type step, radius and shadow. The token tiers of
// apps/desktop/src/app.css are generated from here, so edit the tokens, never that file.
//
// Components consume the semantic tier, never the primitives.

import {
  type ColorScheme,
  type Contrast,
  duration,
  easing,
  em,
  fontStack,
  hex,
  layer,
  mix,
  px,
  ref,
  rgba,
  shadow,
  type TailwindAliasGroup,
  type TokenDefinition,
  type TokenGroup,
  type TokenValue,
  transparent,
  typeStyle,
} from "./token-types.ts";

function scale(
  prefix: string,
  stops: readonly (readonly [number | string, string])[]
): readonly TokenDefinition[] {
  return stops.map(([stop, value]) => ({ name: `color-${prefix}-${stop}`, value: hex(value) }));
}

/** Find-in-page's amber, the same in both themes so a match reads the same on either ground. */
function findMatch(name: string, percent: number): TokenDefinition {
  const value = mix("srgb", hex("#d9a514"), percent, transparent);

  return { dark: value, name, value };
}

function alias(name: string, from: string): TokenDefinition {
  return { name, value: ref(from) };
}

export const PRIMITIVE_GROUPS: readonly TokenGroup[] = [
  {
    comment: [
      "Brand — terracotta. Identity only (app icon, About screen).",
      "Never on interactive UI — that's primary-*.",
    ],
    tokens: scale("brand", [
      [50, "#f9ebe7"],
      [100, "#f0cec5"],
      [200, "#e3a798"],
      [300, "#d18270"],
      [400, "#c06a58"],
      [500, "#a65544"],
      [600, "#8b4537"],
      [700, "#6e372c"],
      [800, "#4d2720"],
      [900, "#2a1612"],
    ]),
  },
  {
    comment: ["Primary — teal. Active, link, current, primary action."],
    tokens: scale("primary", [
      [50, "#e6faf4"],
      [100, "#b3f0de"],
      [200, "#80e6c8"],
      [300, "#4ddcb2"],
      [400, "#2dd4a8"],
      [500, "#1aae8a"],
      [600, "#14896c"],
      [700, "#0e644e"],
      [800, "#083f30"],
      [900, "#041f18"],
    ]),
  },
  {
    comment: ["Neutral — warm gray, NOT blue-gray"],
    tokens: scale("neutral", [
      [0, "#ffffff"],
      [50, "#f8f8f6"],
      [100, "#f0efed"],
      [150, "#e6e5e2"],
      [200, "#d5d4d0"],
      [300, "#b5b4af"],
      [400, "#908f8a"],
      [500, "#6e6d69"],
      [600, "#53524f"],
      [700, "#3a3a37"],
      [800, "#272724"],
      [850, "#1e1e1b"],
      [900, "#161613"],
      [950, "#0f0f0d"],
    ]),
  },
  {
    comment: ["Warning — amber, for soft attention (due-soon, notice)."],
    tokens: scale("warning", [
      [400, "#e8a44c"],
      [500, "#c78f3a"],
      [600, "#8f6526"],
    ]),
  },
  {
    comment: ["Danger — red, for destructive / overdue."],
    tokens: scale("danger", [
      [400, "#f87171"],
      [500, "#ef4444"],
      [600, "#dc2626"],
    ]),
  },
  {
    comment: [
      "Status colors (match Tailwind defaults — intentional).",
      "Used as user-assignable category colors, NOT semantic status.",
    ],
    tokens: [
      ...scale("red", [
        [400, "#f87171"],
        [500, "#ef4444"],
        [600, "#dc2626"],
      ]),
      ...scale("yellow", [
        [400, "#fbbf24"],
        [500, "#f59e0b"],
      ]),
      ...scale("blue", [
        [400, "#60a5fa"],
        [500, "#3b82f6"],
      ]),
      ...scale("green", [
        [400, "#34d399"],
        [500, "#10b981"],
      ]),
      ...scale("purple", [
        [400, "#a78bfa"],
        [500, "#8b5cf6"],
      ]),
      ...scale("pink", [
        [400, "#f472b6"],
        [500, "#ec4899"],
      ]),
    ],
  },
  {
    comment: [
      "Folder / category palette (fixed set, user-assignable), and grey for a page in no folder",
    ],
    tokens: scale("folder", [
      ["red", "#d9577a"],
      ["orange", "#e09b4a"],
      ["yellow", "#c4a143"],
      ["green", "#57a872"],
      ["teal", "#3dbda7"],
      ["blue", "#539bf5"],
      ["purple", "#9b8ae8"],
      ["pink", "#db6c9e"],
      ["none", "#908f8a"],
    ]),
  },
  {
    comment: ["Typography"],
    tokens: [
      {
        name: "font-sans",
        value: fontStack(["-apple-system", "SF Pro Text", "system-ui", "sans-serif"]),
      },
      {
        name: "font-display",
        value: fontStack(["-apple-system", "SF Pro Display", "system-ui", "sans-serif"]),
      },
      { name: "font-mono", value: fontStack(["SF Mono", "ui-monospace", "monospace"]) },
    ],
  },
  {
    comment: ["Border Radius"],
    tokens: [
      { name: "radius", value: px(6) },
      { name: "radius-sm", value: px(4) },
      { name: "radius-md", value: px(6) },
      { name: "radius-lg", value: px(8) },
      { name: "radius-xl", value: px(12) },
    ],
  },
];

const SELECTION_TINT = hex("#2dd4a8");

/**
 * The one curve every moment eases on, an ease-out quart. It answers a click at once, but spends
 * long enough in the middle of a move for the eye to follow it; a stronger ease-out looks finished
 * in a third of its length, so the motion barely registers.
 */
export const EASE_OUT_POINTS = [0.25, 1, 0.5, 1] as const;
export const EASE_OUT = `cubic-bezier(${EASE_OUT_POINTS.join(", ")})`;

/**
 * The motion scale, in ms. Quick is for hover and press feedback and for anything leaving; base for
 * a row gliding or a popover arriving; slow for a dialog presenting or a long glide. Nothing waits
 * on any of them: the result is on screen and focusable in the first frame.
 */
export const MOTION = { base: 240, quick: 150, slow: 320 } as const;

/** One value for both schemes, since its ring is a themed hairline. */
const POPOVER_SHADOW = shadow(
  layer(0, 0, 0, 0.5, ref("border-hairline-strong")),
  layer(0, 2, 6, 0, rgba(0, 0, 0, 0.06)),
  layer(0, 18, 48, 0, rgba(0, 0, 0, 0.18))
);

export const SEMANTIC_GROUPS: readonly TokenGroup[] = [
  {
    comment: ["Identity"],
    tokens: [
      {
        dark: ref("color-brand-400"),
        doc: "Terracotta. Identity-only — never on interactive UI.",
        name: "brand-identity",
        value: ref("color-brand-500"),
      },
    ],
  },
  {
    comment: ["Surfaces"],
    tokens: [
      { dark: hex("#161613"), name: "surface-primary", value: hex("#ffffff") },
      { dark: hex("#141412"), name: "surface-secondary", value: hex("#fbfbf9") },
      { dark: hex("#121210"), name: "surface-tertiary", value: hex("#f6f6f4") },
      {
        dark: hex("#232321"),
        doc: "The desktop sidebar, the one pane a shade off the shared content ground. Lighter than that ground in dark, where surfaces lighten as they come forward and hairlines are white at a fixed alpha, so they stay visible on it.",
        name: "surface-sidebar",
        value: hex("#f3f2ef"),
      },
      { dark: hex("#1c1c19"), name: "surface-elevated", value: hex("#ffffff") },
      { dark: hex("#0f0f0d"), name: "surface-inset", value: hex("#eae9e6") },
      { dark: hex("#272724"), name: "surface-hover", value: hex("#f0efed") },
      { dark: hex("#3a3a37"), name: "surface-active", value: hex("#e6e5e2") },
      {
        dark: mix("srgb", SELECTION_TINT, 12, transparent),
        name: "surface-selected",
        value: mix("srgb", SELECTION_TINT, 10, transparent),
      },
      { dark: hex("#2f2f2c"), name: "surface-nav-selected", value: hex("#ebeae7") },
    ],
  },
  {
    comment: ["Text"],
    tokens: [
      { dark: hex("#f0efed"), name: "text-primary", value: hex("#161613") },
      { dark: hex("#b0afaa"), name: "text-secondary", value: hex("#5a5955") },
      // The faintest text a reader has to read: 4.5:1 on every row surface, a hovered row and the
      // inset fill included. An opacity step on any text token drops below 4.5:1 by /75, so faded
      // text is for separators and icons.
      {
        contrast: { dark: hex("#bcbbb6"), light: hex("#53524f") },
        dark: hex("#999893"),
        name: "text-tertiary",
        value: hex("#666561"),
      },
      // 3.3:1 on white: disabled controls and display-size type only, never body-size text.
      {
        contrast: { dark: hex("#a3a29d"), light: hex("#62615d") },
        dark: hex("#8e8d88"),
        name: "text-disabled",
        value: hex("#8e8d88"),
      },
      { dark: hex("#161613"), name: "text-inverse", value: hex("#ffffff") },
      { dark: hex("#2dd4a8"), name: "text-brand", value: hex("#14896c") },
      { dark: hex("#2dd4a8"), name: "text-link", value: hex("#1aae8a") },
      // text-link's light value is 2.8:1 on white; teal a reader has to read as text needs 4.5:1.
      { dark: hex("#2dd4a8"), name: "text-action", value: hex("#117a60") },
      // status-due-soon is 2.9:1 as text. Its bright step stays for flags and checkbox strokes, where
      // darkening it would merge with overdue red for a red-green colour-blind reader.
      { dark: hex("#f59e42"), name: "text-due-soon", value: hex("#8f5509") },
      // status-overdue is 4.3:1 as text on a chip. Destructive buttons and late flags keep its
      // brighter red.
      { dark: hex("#f87171"), name: "text-overdue", value: hex("#b91c1c") },
    ],
  },
  {
    comment: ["Borders"],
    tokens: [
      {
        contrast: { dark: hex("#6e6d69"), light: hex("#908f8a") },
        dark: hex("#3a3a37"),
        name: "border-primary",
        value: hex("#d5d4d0"),
      },
      {
        contrast: { dark: hex("#53524f"), light: hex("#b5b4af") },
        dark: hex("#272724"),
        name: "border-secondary",
        value: hex("#e6e5e2"),
      },
      {
        contrast: { dark: hex("#3a3a37"), light: hex("#d5d4d0") },
        dark: hex("#1e1e1b"),
        name: "border-subtle",
        value: hex("#f0efed"),
      },
      { dark: hex("#2dd4a8"), name: "border-focus", value: hex("#2dd4a8") },
      // An unchecked checkbox's stroke. border-primary is 1.6:1 on the dark ground and 1.3:1 on a
      // selected row; this is 3.3:1 on that row. Light's is 1.5:1 on white until Increase Contrast.
      {
        contrast: { dark: hex("#a3a29d"), light: hex("#7a7975") },
        dark: hex("#7a7975"),
        name: "border-control",
        value: hex("#d5d4d0"),
      },
    ],
  },
  {
    comment: [
      "Desktop — the Mac's grounds, lines and fills. Not a native group, so the phone keeps the",
      "shared surfaces and borders above until it takes its own polish.",
    ],
    tokens: [
      {
        dark: hex("#1b1b19"),
        doc: "The list and page panes' one ground.",
        name: "surface-content",
        value: hex("#fbfbf9"),
      },
      {
        dark: hex("#1b1b19"),
        doc: "Settings' window, the ground its cards sit on, as System Settings draws it. In light a shade under the white cards and a shade over the sidebar, so the nav still reads as a sidebar; dark keeps the content ground.",
        name: "surface-settings",
        value: hex("#f8f7f5"),
      },
      {
        dark: hex("#2c2c2a"),
        doc: "A Settings card. Dark is a step over the popover grey, which is only a shade off the sidebar, and still leaves a raised button 1.5:1 off the card.",
        name: "surface-settings-card",
        value: hex("#ffffff"),
      },
      { dark: hex("#262624"), name: "surface-popover", value: hex("#ffffff") },
      {
        dark: hex("#262624"),
        doc: "A popover whose rows sit in cards, as the scheduling pickers' do. In light the sidebar's grey, so the white cards read by their fill as Settings' do; dark keeps the popover's ground, which must stay lighter than the window it floats over.",
        name: "surface-popover-grouped",
        value: hex("#f3f2ef"),
      },
      { dark: rgba(255, 255, 255, 0.07), name: "surface-chip", value: hex("#f3f2ef") },
      {
        dark: hex("#4a4a47"),
        doc: "A control lifted off a chip-filled track or the window. In dark it is a clear step lighter than a track, as the Mac's buttons are: the lightest that keeps a picker's tertiary chevron at 3:1 on it.",
        name: "surface-raised",
        value: hex("#ffffff"),
      },
      {
        dark: hex("#fca5a5"),
        doc: "A destructive word on a raised control, as Reset and Delete in Settings. Dark's raised fill is light enough that the overdue red falls under 4.5:1 on it.",
        name: "text-destructive-raised",
        value: hex("#b91c1c"),
      },
      {
        dark: hex("#2dd4a8"),
        doc: "The word Now on the page on now, in the now line's teal. Light is a step deeper than text-action, which falls under 4.5:1 on a hover or the sidebar's selection.",
        name: "text-now",
        value: hex("#0f7259"),
      },
      {
        dark: rgba(255, 255, 255, 0.06),
        doc: "A hover in the sidebar. Its ground is a shade off the content's, which leaves no room for a stronger fill before grey text falls below 4.5:1.",
        name: "surface-hover-fill",
        value: rgba(22, 22, 19, 0.05),
      },
      {
        dark: rgba(255, 255, 255, 0.09),
        doc: "A hover on a ghost button in the list and the page, where the fill marks a small target. The strongest fill that keeps grey text at 4.5:1 on the content ground.",
        name: "surface-content-hover",
        value: rgba(22, 22, 19, 0.1),
      },
      {
        dark: rgba(255, 255, 255, 0.05),
        doc: "A hover on a list row, at the sidebar's weight. Lighter than the selection, so the row that is open leads and the one under the pointer only reads as a target.",
        name: "surface-row-hover",
        value: rgba(22, 22, 19, 0.045),
      },
      {
        dark: rgba(255, 255, 255, 0.045),
        doc: "A hover in a menu or picker. Dark's popover is its lightest ground, so the fill that keeps grey text at 4.5:1 there is half the content's; it still shows, where the old solid hover matched the popover.",
        name: "surface-popover-hover",
        value: rgba(22, 22, 19, 0.1),
      },
      // Each tint is the strongest that keeps text-tertiary, a row's date or a sidebar count,
      // at 4.5:1 on it; the lighter sidebar ground leaves dark the least room.
      {
        dark: mix("srgb", SELECTION_TINT, 14, transparent),
        name: "surface-row-selected",
        value: mix("srgb", hex("#1aae8a"), 11, transparent),
      },
      {
        dark: mix("srgb", SELECTION_TINT, 9, transparent),
        name: "surface-sidebar-selected",
        value: mix("srgb", hex("#1aae8a"), 12, transparent),
      },
      {
        contrast: { dark: rgba(255, 255, 255, 0.22), light: rgba(22, 22, 19, 0.22) },
        dark: rgba(255, 255, 255, 0.08),
        name: "border-hairline",
        value: rgba(22, 22, 19, 0.08),
      },
      {
        contrast: { dark: rgba(255, 255, 255, 0.4), light: rgba(22, 22, 19, 0.45) },
        dark: rgba(255, 255, 255, 0.14),
        doc: "A bordered control's edge, and the ring around a popover.",
        name: "border-hairline-strong",
        value: rgba(22, 22, 19, 0.14),
      },
      {
        contrast: { dark: rgba(255, 255, 255, 0.18), light: rgba(22, 22, 19, 0.16) },
        dark: rgba(255, 255, 255, 0.06),
        name: "border-grid",
        value: rgba(22, 22, 19, 0.06),
      },
      {
        dark: rgba(0, 0, 0, 0.22),
        doc: "A segmented control's track on a card already filled with the chip tint: a step darker than the card.",
        name: "surface-track-on-card",
        value: rgba(22, 22, 19, 0.06),
      },
      findMatch("surface-find-match", 30),
      findMatch("surface-find-match-active", 55),
      findMatch("border-find-match-active", 70),
      {
        dark: rgba(0, 0, 0, 0.25),
        doc: "What dims the window behind Quick Add and search, light enough that it still reads.",
        name: "overlay-dim",
        value: rgba(0, 0, 0, 0.06),
      },
      // The smart-list icons hold 3:1 on the sidebar and its selection; the light amber and teal
      // are a step deeper than the dark ones, which reach only about 2:1 on the light sidebar.
      { dark: hex("#d99a2b"), name: "icon-today", value: hex("#a8741a") },
      {
        dark: ref("color-brand-300"),
        doc: "Terracotta on a row's icon, the one exception to brand-identity's rule: decoration, not a control's colour.",
        name: "icon-upcoming",
        value: ref("color-brand-400"),
      },
      { dark: ref("color-primary-400"), name: "icon-inbox", value: ref("color-primary-600") },
    ],
  },
  {
    comment: ["Interactive"],
    tokens: [
      { dark: hex("#2dd4a8"), name: "interactive-primary", value: hex("#1aae8a") },
      { dark: hex("#4ddcb2"), name: "interactive-primary-hover", value: hex("#14896c") },
      // Solid fills behind a white label, 4.5:1 in both themes; interactive-primary is 2.8:1 in light and 1.9:1 in dark.
      { dark: hex("#117a60"), name: "interactive-fill", value: hex("#117a60") },
      { dark: hex("#6b6a66"), name: "interactive-fill-neutral", value: hex("#5a5955") },
      { dark: hex("#272724"), name: "interactive-secondary", value: hex("#f0efed") },
      { dark: hex("#3a3a37"), name: "interactive-secondary-hover", value: hex("#e6e5e2") },
    ],
  },
  {
    comment: ["Status"],
    tokens: [
      { dark: hex("#f87171"), name: "status-overdue", value: hex("#dc2626") },
      { dark: hex("#f59e42"), name: "status-due-soon", value: hex("#d4850f") },
      { dark: hex("#60a5fa"), name: "status-open", value: hex("#3b82f6") },
      { dark: hex("#34d399"), name: "status-done", value: hex("#10b981") },
    ],
  },
  {
    comment: ["Priority"],
    tokens: [
      // Urgent's own hue, so red means only late. At least 4.5:1 as text on every surface a row
      // sits on, the selected row included, so one value serves the mark and the checkbox.
      { dark: hex("#a78bfa"), name: "priority-urgent", value: hex("#7c3aed") },
    ],
  },
  {
    comment: ["Code (each at least 4.5:1 on surface-inset, a code block's fill)"],
    darkComment: ["Code"],
    tokens: [
      { dark: hex("#c4b5fd"), name: "code-keyword", value: hex("#6d28d9") },
      { dark: hex("#86efac"), name: "code-string", value: hex("#166534") },
      { dark: hex("#fdba74"), name: "code-number", value: hex("#9a3412") },
      { dark: hex("#93c5fd"), name: "code-title", value: hex("#1d4ed8") },
      { dark: hex("#5eead4"), name: "code-type", value: hex("#115e59") },
      { dark: ref("text-tertiary"), name: "code-comment", value: ref("text-secondary") },
      { dark: hex("#fca5a5"), name: "code-deletion", value: hex("#b91c1c") },
    ],
  },
  {
    comment: ["Shadows (theme-aware — used via var(), not Tailwind utilities)"],
    darkComment: ["Shadows"],
    tokens: [
      {
        dark: shadow(layer(0, 1, 2, 0, rgba(0, 0, 0, 0.2))),
        name: "shadow-app-sm",
        value: shadow(layer(0, 1, 2, 0, rgba(0, 0, 0, 0.04))),
      },
      {
        dark: shadow(layer(0, 2, 8, 0, rgba(0, 0, 0, 0.3)), layer(0, 1, 2, 0, rgba(0, 0, 0, 0.2))),
        name: "shadow-app-md",
        value: shadow(
          layer(0, 2, 8, 0, rgba(0, 0, 0, 0.08)),
          layer(0, 1, 2, 0, rgba(0, 0, 0, 0.04))
        ),
      },
      {
        dark: shadow(layer(0, 8, 24, 0, rgba(0, 0, 0, 0.4)), layer(0, 2, 8, 0, rgba(0, 0, 0, 0.2))),
        name: "shadow-app-lg",
        value: shadow(
          layer(0, 8, 24, 0, rgba(0, 0, 0, 0.12)),
          layer(0, 2, 8, 0, rgba(0, 0, 0, 0.06))
        ),
      },
      { dark: POPOVER_SHADOW, name: "shadow-app-popover", value: POPOVER_SHADOW },
      {
        dark: shadow(layer(0, 1, 2, 0, rgba(0, 0, 0, 0.25))),
        doc: "A switch's white thumb, the same in both themes so it reads on the teal track.",
        name: "shadow-switch-thumb",
        value: shadow(layer(0, 1, 2, 0, rgba(0, 0, 0, 0.25))),
      },
    ],
  },
  {
    comment: ["Motion (used via var())"],
    tokens: [
      {
        doc: "Tailwind's own `ease-out` reads this name too, so that utility takes the one curve.",
        name: "ease-out",
        value: easing(EASE_OUT),
      },
      { name: "motion-quick", value: duration(MOTION.quick) },
      { name: "motion-base", value: duration(MOTION.base) },
      { name: "motion-slow", value: duration(MOTION.slow) },
    ],
  },
  {
    comment: ["Letter spacing"],
    tokens: [
      { name: "tracking-tight", value: em(-0.02) },
      { name: "tracking-normal", value: em(0) },
      { name: "tracking-wide", value: em(0.03) },
    ],
  },
  {
    comment: [
      "Type scale (CSS font shorthand — use via font: var(--text-*))",
      "Every size is one of 11, 12, 13, 14, 15, 18, 22 and 28, at weight 400, 500 or 600.",
    ],
    tokens: [
      { name: "text-page-title", value: typeStyle(600, 28, 1.2, "display") },
      { name: "text-title", value: typeStyle(600, 22, 1.25, "display") },
      { name: "text-heading-lg", value: typeStyle(500, 18, 1.4, "sans") },
      { name: "text-heading-sm", value: typeStyle(500, 15, 1.4, "sans") },
      { name: "text-body", value: typeStyle(400, 14, 1.6, "sans") },
      { name: "text-body-sm", value: typeStyle(400, 13, 1.5, "sans") },
      { name: "text-ui", value: typeStyle(500, 13, 1.3, "sans") },
      { name: "text-ui-sm", value: typeStyle(500, 11, 1.3, "sans") },
      { name: "text-mono", value: typeStyle(400, 12, 1.5, "mono") },
    ],
  },
  {
    comment: ["shadcn/ui backward-compatible aliases"],
    tokens: [
      alias("background", "surface-content"),
      alias("foreground", "text-primary"),
      alias("card", "surface-popover"),
      alias("card-foreground", "text-primary"),
      alias("popover", "surface-popover"),
      alias("popover-foreground", "text-primary"),
      alias("primary", "interactive-primary"),
      alias("primary-foreground", "text-inverse"),
      alias("secondary", "interactive-secondary"),
      alias("secondary-foreground", "text-primary"),
      alias("muted", "surface-inset"),
      alias("muted-foreground", "text-secondary"),
      alias("accent", "surface-popover-hover"),
      alias("accent-foreground", "text-primary"),
      alias("destructive", "status-overdue"),
      alias("border", "border-hairline-strong"),
      alias("input", "border-hairline-strong"),
      alias("ring", "border-focus"),
    ],
  },
  {
    comment: null,
    darkComment: ["Chart colors"],
    tokens: [
      { dark: hex("#f87171"), name: "chart-1", value: hex("#e5534b") },
      { dark: hex("#2dd4a8"), name: "chart-2", value: hex("#1aae8a") },
      { dark: hex("#60a5fa"), name: "chart-3", value: hex("#539bf5") },
      { dark: hex("#f59e42"), name: "chart-4", value: hex("#d4850f") },
      { dark: hex("#a78bfa"), name: "chart-5", value: hex("#9b8ae8") },
    ],
  },
  {
    comment: null,
    tokens: [
      alias("sidebar", "surface-sidebar"),
      alias("sidebar-foreground", "text-primary"),
      alias("sidebar-primary", "interactive-primary"),
      alias("sidebar-primary-foreground", "text-inverse"),
      alias("sidebar-accent", "surface-hover-fill"),
      alias("sidebar-accent-foreground", "text-primary"),
      alias("sidebar-border", "border-hairline"),
      alias("sidebar-ring", "border-focus"),
    ],
  },
  {
    comment: null,
    darkComment: ["Titlebar"],
    tokens: [
      { dark: hex("#121210"), name: "titlebar", value: hex("#f6f6f4") },
      alias("titlebar-border", "border-hairline"),
    ],
  },
];

const bridge = (...names: readonly string[]) => names.map((from) => ({ from, name: from }));

export const TAILWIND_ALIAS_GROUPS: readonly TailwindAliasGroup[] = [
  {
    aliases: bridge(
      "surface-primary",
      "surface-secondary",
      "surface-tertiary",
      "surface-elevated",
      "surface-inset",
      "surface-hover",
      "surface-active",
      "surface-selected",
      "surface-nav-selected",
      "surface-content",
      "surface-settings",
      "surface-settings-card",
      "surface-popover",
      "surface-popover-grouped",
      "surface-chip",
      "surface-track-on-card",
      "surface-raised",
      "surface-hover-fill",
      "surface-content-hover",
      "surface-row-hover",
      "surface-popover-hover",
      "surface-row-selected",
      "surface-sidebar-selected",
      "overlay-dim"
    ),
    comment: ["Semantic surface tokens"],
  },
  {
    aliases: bridge(
      "text-primary",
      "text-secondary",
      "text-tertiary",
      "text-disabled",
      "text-inverse",
      "text-brand",
      "text-link"
    ),
    comment: ["Semantic text tokens"],
  },
  {
    aliases: bridge("icon-today", "icon-upcoming", "icon-inbox"),
    comment: ["Smart-list icons"],
  },
  {
    aliases: bridge(
      "border-primary",
      "border-secondary",
      "border-subtle",
      "border-focus",
      "border-control",
      "border-hairline",
      "border-hairline-strong",
      "border-grid"
    ),
    comment: ["Semantic border tokens"],
  },
  {
    aliases: bridge(
      "interactive-primary",
      "interactive-primary-hover",
      "interactive-fill",
      "interactive-secondary",
      "interactive-secondary-hover"
    ),
    comment: ["Semantic interactive tokens"],
  },
  {
    aliases: bridge("status-overdue", "status-due-soon", "status-open", "status-done"),
    comment: ["Semantic status tokens"],
  },
  {
    aliases: bridge("priority-urgent"),
    comment: ["Semantic priority tokens"],
  },
  {
    aliases: [
      { from: "text-tertiary", name: "subtle" },
      { from: "text-disabled", name: "faint" },
      { from: "text-due-soon", name: "due-soon" },
      { from: "text-overdue", name: "overdue" },
      { from: "text-action", name: "action" },
      { from: "text-now", name: "now" },
      { from: "text-destructive-raised", name: "destructive-raised" },
    ],
    comment: ["Short aliases (avoid double text- prefix)"],
  },
  {
    aliases: bridge(
      "background",
      "foreground",
      "card",
      "card-foreground",
      "popover",
      "popover-foreground",
      "primary",
      "primary-foreground",
      "secondary",
      "secondary-foreground",
      "muted",
      "muted-foreground",
      "accent",
      "accent-foreground",
      "destructive",
      "border",
      "input",
      "ring",
      "chart-1",
      "chart-2",
      "chart-3",
      "chart-4",
      "chart-5",
      "sidebar",
      "sidebar-foreground",
      "sidebar-primary",
      "sidebar-primary-foreground",
      "sidebar-accent",
      "sidebar-accent-foreground",
      "sidebar-border",
      "sidebar-ring",
      "titlebar",
      "titlebar-border"
    ),
    comment: ["shadcn/ui backward-compatible aliases"],
  },
];

/** Tailwind's defaults for a transition utility that names no length or curve, such as a bare
 *  `transition-colors`, pointed at the motion scale. */
export const TAILWIND_MOTION_DEFAULTS: readonly { readonly name: string; readonly from: string }[] =
  [
    { from: "motion-quick", name: "default-transition-duration" },
    { from: "ease-out", name: "default-transition-timing-function" },
  ];

function index(groups: readonly TokenGroup[]): ReadonlyMap<string, TokenDefinition> {
  return new Map(groups.flatMap((g) => g.tokens.map((t) => [t.name, t] as const)));
}

export const PRIMITIVES: ReadonlyMap<string, TokenDefinition> = index(PRIMITIVE_GROUPS);
export const SEMANTIC_TOKENS: ReadonlyMap<string, TokenDefinition> = index(SEMANTIC_GROUPS);

export const ALL_TOKENS: ReadonlyMap<string, TokenDefinition> = new Map([
  ...PRIMITIVES,
  ...SEMANTIC_TOKENS,
]);

/**
 * Throws on an unknown name. Falls back to the light value when the token has no dark one, and to
 * the standard value when it has no contrast one.
 */
export function tokenValue(
  name: string,
  scheme: ColorScheme,
  contrast: Contrast = "standard"
): TokenValue {
  const token = ALL_TOKENS.get(name);
  if (!token) throw new Error(`Unknown design token: ${name}`);

  const contrastValue = contrast === "more" ? token.contrast?.[scheme] : undefined;
  if (contrastValue) return contrastValue;

  return scheme === "dark" ? (token.dark ?? token.value) : token.value;
}

/** The `#rrggbb` a token resolves to, following refs. Throws unless the value is a flat color. */
export function tokenHex(
  name: string,
  scheme: ColorScheme,
  contrast: Contrast = "standard"
): string {
  const seen = new Set<string>();
  let current = name;
  for (;;) {
    if (seen.has(current)) throw new Error(`Cyclic design token reference at: ${current}`);
    seen.add(current);
    const value = tokenValue(current, scheme, contrast);
    if (value.kind === "hex") return value.hex;
    if (value.kind !== "ref") {
      throw new Error(`Design token ${name} does not resolve to a hex color (${value.kind})`);
    }
    current = value.token;
  }
}
