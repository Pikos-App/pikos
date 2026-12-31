import { DEFAULT_EVENT_COLOR } from "@pikos/core";
import { tokenHex } from "@pikos/ui";
import type { CSSProperties } from "react";

/**
 * Shared Tailwind classes for event chips: compact timed blocks, all-day bars and month chips.
 *
 * Lives in the app, not beside the geometry in `@pikos/core`: Tailwind generates a utility only
 * when its scan finds the literal, and the scan does not reach `packages/core`. Declared there,
 * `h-[19px]` produced no rule and every chip collapsed to its text height. `ALL_DAY_BAR_HEIGHT`
 * still owns the number; these two must agree.
 */
export const CHIP_HEIGHT_CLASS = "h-[calc(19px*var(--calendar-zoom,1))]";

/** A block's title, and a chip's whole text, in its folder's ink (`eventColors`). */
export const BLOCK_INK_CLASS = "text-(--event-ink)";

/** Semibold over a `type-*` class, whose own weight comes later in the stylesheet and wins. */
export const BLOCK_TITLE_WEIGHT_CLASS = "font-semibold!";

/** A block's time line: tabular, at 72% of the folder's ink. */
export const BLOCK_TIME_TEXT_CLASS = "text-(--event-ink)/72 tabular-nums";

/** The leading corners a folder's bar sits in: tighter than the trailing ones, so the bar reads as
 *  an edge rather than a pill. */
export const BAR_EDGE_CLASSES = "rounded-sm rounded-l-[3px] border-l-2";

/** Every chip carries its folder's bar on its leading edge, as a timed block does. The title clips to
 *  its own line, so a line height under the font's letters cuts the tail off a g. */
export const CHIP_BASE_CLASSES =
  `type-body-sm ${CHIP_HEIGHT_CLASS} overflow-hidden truncate ${BAR_EDGE_CLASSES} px-1.5 leading-tight ${BLOCK_TITLE_WEIGHT_CLASS} ${BLOCK_INK_CLASS} transition-[opacity,box-shadow] hover:shadow-sm focus-ring` as const;

/** A chip that carries on from an earlier day or week starts square and without the bar, since
 *  its start is drawn elsewhere. */
export const CONTINUES_BEFORE_CLASS = "rounded-tl-none rounded-bl-none border-l-0";

/**
 * A done or skipped block, bar or chip draws at half strength, with its title unstruck. One whose time has
 * passed but is still open stays at full strength, since it is still to do. It dims once its box's
 * tick has played, or the white check would fade on the teal.
 */
export const CLOSED_BLOCK_CLASS = "opacity-50 has-data-ticking:opacity-100";

/** The day a dragged page would land on, three times the weekend's tint so the two can't be confused. */
export const DROP_TARGET_CLASS = "bg-foreground/[0.06]";

/** Ink at 2% in light and white at 2% in dark, over the grid's ground. */
export const WEEKEND_TINT_CLASS = "bg-foreground/[0.02]";

type Rgb = readonly [number, number, number];

interface EventColors {
  fill: string;
  ink: string;
}

/**
 * How much of the folder colour each theme mixes into the calendar's ground for a block's fill,
 * and into black (light) or white (dark) for its ink. The ink shares are the weakest that keep
 * the time line, at 72% of the ink, above 4.5:1 on every palette colour.
 */
const EVENT_MIX = {
  dark: { fill: 0.24, ink: 0.4, inkToward: [255, 255, 255] },
  light: { fill: 0.24, ink: 0.25, inkToward: [0, 0, 0] },
} as const satisfies Record<string, { fill: number; ink: number; inkToward: Rgb }>;

export type EventScheme = keyof typeof EVENT_MIX;

function parseHex(hex: string): Rgb | null {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!result) return null;

  return [parseInt(result[1]!, 16), parseInt(result[2]!, 16), parseInt(result[3]!, 16)];
}

function mixRgb(a: Rgb, b: Rgb, shareOfA: number): Rgb {
  return [0, 1, 2].map((i) => a[i]! * shareOfA + b[i]! * (1 - shareOfA)) as unknown as Rgb;
}

function toHex(rgb: Rgb): string {
  return `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
}

/** A block's fill and ink for a folder colour, opaque, over the calendar's ground in `scheme`. */
export function eventColors(color: string, scheme: EventScheme): EventColors {
  const rgb = parseHex(color) ?? parseHex(DEFAULT_EVENT_COLOR)!;
  const ground = parseHex(tokenHex("surface-content", scheme))!;
  const mix = EVENT_MIX[scheme];

  return {
    fill: toHex(mixRgb(rgb, ground, mix.fill)),
    ink: toHex(mixRgb(rgb, mix.inkToward, mix.ink)),
  };
}

/**
 * Inline colours for a chip or block; app.css picks the theme's pair as `--event-fill` and
 * `--event-ink`. The cast is needed because custom properties aren't part of CSSProperties.
 */
export function chipFolderStyle(folderColor?: string | null): CSSProperties {
  const color = folderColor ?? DEFAULT_EVENT_COLOR;
  const light = eventColors(color, "light");
  const dark = eventColors(color, "dark");

  return {
    "--event-color": color,
    "--event-fill-dark": dark.fill,
    "--event-fill-light": light.fill,
    "--event-ink-dark": dark.ink,
    "--event-ink-light": light.ink,
  } as CSSProperties;
}
