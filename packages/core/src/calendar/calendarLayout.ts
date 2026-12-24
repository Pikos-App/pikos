import { addDays, parseISO, startOfDay } from "date-fns";

import { formatTimeRange } from "../format/formatTime";
import type { PageSummary } from "../types";
import { formatDateOnly, getLocalTimezone } from "../utils/dates";
import { resolveSyncedInstant } from "../utils/syncedTime";
import { isAllDayPage } from "./allDayLayout";
import {
  CASCADE_OFFSET_PCT,
  COMPACT_BLOCK_HEIGHT,
  MIN_TIMED_MINUTES,
  OVERFLOW_MIN_WIDTH_PX,
  VISIBLE_HOURS,
} from "./calendarConstants";
import {
  addClockMinutes,
  type CalendarMetrics,
  clockMinutesBetween,
  collapsedBandInnerOffset,
  type CollapseGeometry,
  DEFAULT_METRICS,
  fallsShortOf,
  mapHourToY,
  timeToY,
} from "./calendarGeometry";

export interface CalendarBlock {
  page: PageSummary;
  startDate: Date;
  endDate: Date;
  /** Pixels from the grid top. */
  top: number;
  height: number;
  /** True when duration < MIN_TIMED_MINUTES or there is no scheduledEnd. */
  isCompact: boolean;
  /** Percent of the day column's width (0..100). */
  leftPct: number;
  widthPct: number;
  /** One past the deepest page still running when this one starts, 0 for none: the depth the
   *  phone's port computes. The block's indent can be shallower, where close-top pages share one
   *  indent side by side (`split`). */
  cascadeDepth: number;
  /** Set on pages whose titles would collide, which share one slot side by side. */
  split?: BlockSplit;
  /** The event started before this day. */
  isContinuationBefore?: boolean;
  /** The event extends past the end of this day's grid. */
  isContinuationAfter?: boolean;
  /** Some of the block's time falls inside the compressed top band; drives a square top edge. */
  straddlesTopBand?: boolean;
  /** Same for the bottom band. */
  straddlesBottomBand?: boolean;
}

/** A side-by-side slot shared by pages whose titles would collide. */
export interface BlockSplit {
  /** Unique within a day. */
  group: number;
  /** Place in the slot, 0 leftmost, in `compareRawOrder`: earliest first, longest first on a
   *  shared start. */
  rank: number;
  /** Which stay when the slot is too narrow for all, 0 kept first: `compareKeepOrder`. */
  keepRank: number;
  slotLeftPct: number;
  slotWidthPct: number;
}

/**
 * The "+N" that stands for pages folded out of a column, kept apart from CalendarBlock so the pill
 * isn't a synthetic page.
 */
export interface OverflowPill {
  top: number;
  height: number;
  leftPct: number;
  widthPct: number;
  /** In time order, longer first. */
  blocks: CalendarBlock[];
  /** When the folded pages start, "at 1pm" or "9–10:30am"; absent for a collapsed band's pill. */
  when?: string;
  /** Too narrow for the label, so the pill reads "+N". */
  countOnly: boolean;
}

/** Below this at zoom 1, the pill's label wraps or clips. */
const MIN_PILL_HEIGHT_PX = 14;

/** A pill's label is sized by count of characters at this width each (px at zoom 1), plus
 *  `PILL_PADDING_PX` for its padding and border. The calendar's small UI text averages under it. */
const PILL_CHAR_PX = 6.5;
const PILL_PADDING_PX = 10;

/** A block the pill overlaps by no more than this (px at zoom 1) still leaves the pill in free
 *  space: a pill a few pixels into the edge of a page's body covers only its fill. */
const PILL_SLIVER_PX = 12;

/** Gap kept between a pill and the column's right edge. */
const PILL_EDGE_PX = 2;

/** How far past its pages a pill looks for free space before settling for a page's body: an
 *  hour of grid, in quarter-hour chip heights. */
const PILL_FREE_REACH_CHIPS = 4;

/**
 * Folds the blocks a column is too narrow to draw into "+N" pills, and returns what survives. With
 * `columnWidth <= 0` (not measured yet) the input comes back unchanged.
 *
 * A block folds when it would be narrower than OVERFLOW_MIN_WIDTH_PX (scaled by the zoom). Pages
 * sharing a split slot keep as many as fit, longest first, and the survivors take the slot back
 * between them in their order. A block at the column's left edge never folds, so a narrowing column can't empty a
 * stretch of the day.
 *
 * Each run of folded pages that overlap gets one pill. It goes in free space at or soon after
 * their time, else in the body of a page drawn over that time, and never on a drawn title or
 * another pill: a pill over a title hid it and took clicks aimed at that page. It ends by
 * `bottomPx`, where the drawn hours do, even if that leaves it on a title.
 */
export function collapseUnderWidth(
  blocks: CalendarBlock[],
  columnWidth: number,
  chipHeight: number = COMPACT_BLOCK_HEIGHT,
  zoom = 1,
  bottomPx = Number.POSITIVE_INFINITY
): { visible: CalendarBlock[]; pills: OverflowPill[] } {
  if (columnWidth <= 0) return { pills: [], visible: blocks };

  const minWidthPx = OVERFLOW_MIN_WIDTH_PX * zoom;
  const folded = new Set<CalendarBlock>();
  const resplit = new Map<CalendarBlock, CalendarBlock>();

  for (const members of splitGroups(blocks)) {
    const { slotLeftPct, slotWidthPct } = members[0]!.split!;
    const slotPx = (slotWidthPct / 100) * columnWidth;
    const fits = Math.floor(slotPx / minWidthPx + ROUNDING_SLACK);
    const keep = Math.min(members.length, Math.max(fits, slotLeftPct === 0 ? 1 : 0));
    const fillsSlot = members.every((b) => Math.abs(b.widthPct * keep - slotWidthPct) < 0.01);
    if (keep === members.length && fillsSlot) continue;

    const widthPct = keep > 0 ? slotWidthPct / keep : 0;
    const survivors = members.filter((b) => b.split!.keepRank < keep);
    survivors.forEach((b, i) => {
      resplit.set(b, { ...b, leftPct: slotLeftPct + i * widthPct, widthPct });
    });
    for (const b of members) if (b.split!.keepRank >= keep) folded.add(b);
  }

  for (const b of blocks) {
    const isTooNarrow = fallsShortOf((b.widthPct / 100) * columnWidth, minWidthPx);
    if (!b.split && b.leftPct > 0 && isTooNarrow) folded.add(b);
  }

  if (folded.size === 0 && resplit.size === 0) return { pills: [], visible: blocks };

  const visible = blocks.filter((b) => !folded.has(b)).map((b) => resplit.get(b) ?? b);
  const pills: OverflowPill[] = [];
  const foldedRuns = groupByPixelOverlap(blocks.filter((b) => folded.has(b)));
  for (const run of foldedRuns) {
    pills.push(placePill(run, visible, pills, { bottomPx, chipHeight, columnWidth, zoom }));
  }

  return { pills, visible };
}

/** Absorbs float error in a width ratio, so a slot exactly two floors wide holds two. */
const ROUNDING_SLACK = 1e-6;

/** Members of each split slot, by rank. */
function splitGroups(blocks: CalendarBlock[]): CalendarBlock[][] {
  const groups = new Map<number, CalendarBlock[]>();
  for (const b of blocks) {
    if (!b.split) continue;
    const members = groups.get(b.split.group) ?? [];
    members.push(b);
    groups.set(b.split.group, members);
  }

  return [...groups.values()].map((members) =>
    members.sort((a, b) => a.split!.rank - b.split!.rank)
  );
}

/** Blocks whose pixel spans connect. */
function groupByPixelOverlap(blocks: CalendarBlock[]): CalendarBlock[][] {
  const runs: CalendarBlock[][] = [];
  let runEnd = Number.NEGATIVE_INFINITY;
  for (const b of [...blocks].sort((x, y) => x.top - y.top)) {
    if (b.top >= runEnd || runs.length === 0) runs.push([]);
    runs[runs.length - 1]!.push(b);
    runEnd = Math.max(runEnd, b.top + b.height);
  }

  return runs;
}

/** How much of `block`, from its top, no other of the column's `drawn` blocks paints over. */
export function uncoveredHeight(block: CalendarBlock, drawn: CalendarBlock[]): number {
  const bottom = block.top + block.height;
  const covering = drawn.filter(
    (other) => other.top > block.top && other.top < bottom && sharesWidth(block, other)
  );

  return Math.min(bottom, ...covering.map((other) => other.top)) - block.top;
}

/** Blocks side by side in a split slot can meet a rounding error past each other's edge. */
function sharesWidth(a: CalendarBlock, b: CalendarBlock): boolean {
  const sharedPct =
    Math.min(a.leftPct + a.widthPct, b.leftPct + b.widthPct) - Math.max(a.leftPct, b.leftPct);

  return sharedPct > ROUNDING_SLACK;
}

/** How much of a drawn block is its title and time rows, which nothing may cover. */
function titleZoneHeight(block: CalendarBlock, zoom: number): number {
  return block.isCompact ? block.height : Math.min(block.height, CASCADE_MIN_TOP_GAP_PX * zoom);
}

interface PillMetrics {
  bottomPx: number;
  columnWidth: number;
  chipHeight: number;
  zoom: number;
}

function placePill(
  run: CalendarBlock[],
  visible: CalendarBlock[],
  placed: OverflowPill[],
  { bottomPx, chipHeight, columnWidth, zoom }: PillMetrics
): OverflowPill {
  const ordered = [...run].sort(
    (a, b) =>
      a.startDate.getTime() - b.startDate.getTime() ||
      b.endDate.getTime() - a.endDate.getTime() ||
      compareStable(a.page, b.page)
  );
  const when = foldedWhen(ordered);
  const height = Math.max(chipHeight, MIN_PILL_HEIGHT_PX * zoom);
  const roomPx = columnWidth - 2 * PILL_EDGE_PX;
  const fullPx = pillLabelPx(`+${ordered.length} ${when ?? "more"}`, zoom);
  const countOnly = fallsShortOf(roomPx, fullPx);
  const widthPx = Math.min(roomPx, countOnly ? pillLabelPx(`+${ordered.length}`, zoom) : fullPx);
  const x0 = columnWidth - PILL_EDGE_PX - widthPx;
  const x1 = columnWidth - PILL_EDGE_PX;

  const overlapPx = (leftPct: number, widthPct: number) =>
    Math.min(((leftPct + widthPct) / 100) * columnWidth, x1) -
    Math.max((leftPct / 100) * columnWidth, x0);
  const crosses = (top: number, bottom: number, y: number) => top < y + height && y < bottom;
  const blocksInX = visible.filter((b) => overlapPx(b.leftPct, b.widthPct) > 0.5);
  const blocksUnder = blocksInX.filter(
    (b) => overlapPx(b.leftPct, b.widthPct) > PILL_SLIVER_PX * zoom
  );
  const pillsInX = placed.filter((p) => overlapPx(p.leftPct, p.widthPct) > 0.5);

  function spotAt(y: number): "taken" | "body" | "free" {
    const onPill = pillsInX.some((p) => crosses(p.top, p.top + p.height, y));
    const onTitle = blocksInX.some((b) => crosses(b.top, b.top + titleZoneHeight(b, zoom), y));
    if (onPill || onTitle) return "taken";

    return blocksUnder.some((b) => crosses(b.top, b.top + b.height, y)) ? "body" : "free";
  }

  const foldTop = Math.min(...ordered.map((b) => b.top));
  const foldBottom = Math.max(...ordered.map((b) => b.top + b.height));
  const edges = [
    foldTop,
    ...blocksInX.flatMap((b) => [b.top + titleZoneHeight(b, zoom), b.top + b.height]),
    ...pillsInX.map((p) => p.top + p.height),
  ];
  const candidates = [...new Set(edges.filter((y) => y >= foldTop && y + height <= bottomPx))].sort(
    (a, b) => a - b
  );
  const freeReach = foldBottom + PILL_FREE_REACH_CHIPS * chipHeight;
  const top =
    candidates.find((y) => y <= freeReach && spotAt(y) === "free") ??
    candidates.find((y) => spotAt(y) !== "taken") ??
    Math.min(foldTop, bottomPx - height);

  return {
    blocks: ordered,
    countOnly,
    height,
    leftPct: (x0 / columnWidth) * 100,
    top,
    widthPct: (widthPx / columnWidth) * 100,
    ...(when ? { when } : {}),
  };
}

function pillLabelPx(label: string, zoom: number): number {
  return (label.length * PILL_CHAR_PX + PILL_PADDING_PX) * zoom;
}

/** "at 1pm" when the folded pages start together, else the span of their starts. A page carried
 *  over from the day before has no start on this day, so the pill names no time. */
function foldedWhen(ordered: CalendarBlock[]): string | undefined {
  if (ordered.some((b) => b.isContinuationBefore)) return undefined;

  const first = ordered[0]!.startDate;
  const last = ordered[ordered.length - 1]!.startDate;
  const startTogether = first.getTime() === last.getTime();

  return startTogether ? `at ${formatTimeRange(first, first)}` : formatTimeRange(first, last);
}

/**
 * A day's blocks remapped against a collapse geometry. Blocks fully inside a collapsed band
 * leave `visible` for that band's list, for one `+N more` chip. Blocks
 * straddling a boundary stay, with `top` and `height` rewritten through the geometry.
 */
export interface RemappedBlocks {
  visible: CalendarBlock[];
  topCollapsed: CalendarBlock[];
  bottomCollapsed: CalendarBlock[];
}

export function remapBlocksForCollapse(
  blocks: CalendarBlock[],
  geometry: CollapseGeometry,
  minHeight = 4
): RemappedBlocks {
  const { config, hourHeight } = geometry;
  const visible: CalendarBlock[] = [];
  const topCollapsed: CalendarBlock[] = [];
  const bottomCollapsed: CalendarBlock[] = [];

  for (const b of blocks) {
    const startHour = b.top / hourHeight;
    const endHour = (b.top + b.height) / hourHeight;

    if (config.topCollapsed && !fallsShortOf(config.topHour, endHour)) {
      topCollapsed.push(b);
      continue;
    }
    if (config.bottomCollapsed && !fallsShortOf(startHour, config.bottomHour)) {
      bottomCollapsed.push(b);
      continue;
    }

    // A straddling block starts just past the band's pill, so all emerge at the same y whatever
    // their start within the band, with a cue that they extend into it.
    const rawTop = mapHourToY(startHour, geometry);
    const rawBottom = mapHourToY(endHour, geometry);
    const straddlesTopBand = config.topCollapsed && fallsShortOf(startHour, config.topHour);
    const straddlesBottomBand = config.bottomCollapsed && fallsShortOf(config.bottomHour, endHour);
    let newTop = straddlesTopBand
      ? geometry.topBandHeight - collapsedBandInnerOffset(geometry.topBandHeight) + 1
      : rawTop;
    let newBottom = straddlesBottomBand
      ? geometry.middleEnd + collapsedBandInnerOffset(geometry.bottomBandHeight) - 1
      : rawBottom;
    // Squeezed against a band, a block grows away from it rather than into the pill.
    if (newBottom - newTop < minHeight) {
      if (straddlesBottomBand && !straddlesTopBand) newTop = newBottom - minHeight;
      else newBottom = newTop + minHeight;
    }
    visible.push({
      ...b,
      height: newBottom - newTop,
      top: newTop,
      ...(straddlesTopBand ? { straddlesTopBand: true as const } : {}),
      ...(straddlesBottomBand ? { straddlesBottomBand: true as const } : {}),
    });
  }

  return { bottomCollapsed, topCollapsed, visible };
}

/** Overlapping events with tops closer than this (px, about a two-line title and time row) are
 * split into equal sub-columns, because cascading them would put both titles in the same band. */
const CASCADE_MIN_TOP_GAP_PX = 40;

/** Tighter threshold for chip pairs: a chip's single line doesn't reach into a host's title and
 * time row, so 30 minutes apart already separates them. */
const CHIP_COLLISION_GAP_PX = 20;

/** Whether a block from `start` to `end` falls in `[from, to)`. A page with no end has no length
 *  and belongs where its start falls; as an overlap test it would land on no day at exactly
 *  midnight. */
function inSpan(start: Date, end: Date, from: Date, to: Date): boolean {
  return end > start ? start < to && end > from : start >= from && start < to;
}

/**
 * Pages with a timed schedule overlapping `[rangeStart, rangeEnd)`. Multi-day timed events stay
 * out of the all-day row and render as one segment per day they touch. A week view filters once
 * and hands each day the result, rather than every day walking the whole workspace.
 */
export function timedPagesInRange(
  pages: PageSummary[],
  rangeStart: Date,
  rangeEnd: Date
): PageSummary[] {
  checkZone();
  return pages.filter((page) => {
    if (!page.scheduledStart) return false;
    if (isAllDayPage(page.scheduledStart)) return false;
    try {
      // Same instant resolution as positioning, so a synced event shifted across midnight
      // (11pm PT to 2am ET) is filtered onto the day it renders.
      const start = resolveBlockInstant(page, page.scheduledStart);
      const end = page.scheduledEnd ? resolveBlockInstant(page, page.scheduledEnd) : start;
      return inSpan(start, end, rangeStart, rangeEnd);
    } catch (error) {
      noteUnplaceable(page, error);
      return false;
    }
  });
}

/** `timedPagesInRange` for each of `days` in one pass, resolving each page's instants once. */
export function timedPagesByDay(pages: PageSummary[], days: Date[]): PageSummary[][] {
  checkZone();
  const bounds = days.map((day) => {
    const start = startOfDay(day);
    return { end: addDays(start, 1), start };
  });
  const byDay: PageSummary[][] = days.map(() => []);
  const first = bounds[0];
  const last = bounds[bounds.length - 1];
  if (!first || !last) return byDay;
  // Dates compare as strings, so a page dated well clear of the days skips the parse. A day of
  // slack each side covers a synced event whose zone moves it across midnight.
  const before = formatDateOnly(addDays(first.start, -1));
  const after = formatDateOnly(addDays(last.end, 1));
  for (const page of pages) {
    if (!page.scheduledStart || isAllDayPage(page.scheduledStart)) continue;
    if (page.scheduledStart.slice(0, 10) >= after) continue;
    if ((page.scheduledEnd ?? page.scheduledStart).slice(0, 10) < before) continue;
    let start: Date;
    let end: Date;
    try {
      start = resolveBlockInstant(page, page.scheduledStart);
      end = page.scheduledEnd ? resolveBlockInstant(page, page.scheduledEnd) : start;
    } catch (error) {
      noteUnplaceable(page, error);
      continue;
    }
    bounds.forEach((day, i) => {
      if (inSpan(start, end, day.start, day.end)) byDay[i]!.push(page);
    });
  }
  return byDay;
}

/** Resolves the instants of `pages` ahead of a layout that will need them, such as idle work
 *  before a step to a neighbouring week. */
export function warmBlockInstants(pages: PageSummary[]): void {
  checkZone();
  for (const page of pages) {
    if (!page.scheduledStart || isAllDayPage(page.scheduledStart)) continue;
    try {
      resolveBlockInstant(page, page.scheduledStart);
      if (page.scheduledEnd) resolveBlockInstant(page, page.scheduledEnd);
    } catch (error) {
      noteUnplaceable(page, error);
    }
  }
}

/**
 * Positioned blocks for `day`; all-day events are excluded (see `buildAllDayItems`).
 *
 * A page indents CASCADE_OFFSET_PCT past the pages still running when it starts and paints over
 * them, so every title stays in sight. Pages whose tops are within CASCADE_MIN_TOP_GAP_PX would
 * put their titles in one band, so they share one indent side by side instead (`split`).
 * `collapseUnderWidth` then folds what the measured column can't hold.
 *
 * An event spanning midnight appears on each day it touches, with `isContinuationBefore` and
 * `isContinuationAfter` marking the cut edges.
 */
export function buildDayBlocks(
  pages: PageSummary[],
  day: Date,
  metrics: CalendarMetrics = DEFAULT_METRICS
): CalendarBlock[] {
  const dayStart = startOfDay(day);
  const dayEnd = addDays(dayStart, 1);

  const overlapping = timedPagesInRange(pages, dayStart, dayEnd);

  if (overlapping.length === 0) return [];

  const raws: RawBlock[] = overlapping.map((page) =>
    buildRawBlock(page, dayStart, dayEnd, metrics)
  );

  raws.sort(compareRawOrder);

  const blocks: CalendarBlock[] = [];
  let splitGroup = 0;

  for (const cluster of groupIntoClusters(raws)) {
    const depths = cascadeDepths(cluster);
    const components = findTextCollisionComponents(cluster, metrics.zoom);
    const indents = componentIndents(cluster, components);

    components.forEach((component, c) => {
      const slotLeftPct = Math.min(indents[c]! * CASCADE_OFFSET_PCT, 100);
      const slotWidthPct = 100 - slotLeftPct;
      const isSplit = component.length > 1;
      const group = isSplit ? splitGroup++ : -1;
      const widthPct = slotWidthPct / component.length;
      const keepOrder = [...component].sort((x, y) => compareKeepOrder(cluster[x]!, cluster[y]!));

      [...component]
        .sort((x, y) => compareRawOrder(cluster[x]!, cluster[y]!))
        .forEach((i, rank) => {
          const keepRank = keepOrder.indexOf(i);
          const raw = cluster[i]!;
          blocks.push({
            cascadeDepth: depths[i]!,
            endDate: raw.endDate,
            height: raw.height,
            isCompact: raw.isCompact,
            leftPct: slotLeftPct + rank * widthPct,
            page: raw.page,
            startDate: raw.startDate,
            top: raw.top,
            widthPct,
            ...(isSplit ? { split: { group, keepRank, rank, slotLeftPct, slotWidthPct } } : {}),
            ...(raw.isContinuationAfter ? { isContinuationAfter: true as const } : {}),
            ...(raw.isContinuationBefore ? { isContinuationBefore: true as const } : {}),
          });
        });
    });
  }

  // A page paints over every page running when it starts, which all start no later.
  blocks.sort((a, b) => a.top - b.top || a.leftPct - b.leftPct);

  return blocks;
}

/**
 * Connected components of events drawn over each other whose tops are close enough for their
 * headers to collide, as
 * cluster indices, each sorted by `compareRawOrder` and the components by their first member.
 *
 * A chip clashes with another event only when it lands in that event's header area, and two
 * chips only at near-identical times. This keeps a 2h block with three point reminders inside
 * it from squeezing every chip into a tiny sub-column.
 */
function findTextCollisionComponents(cluster: RawBlock[], zoom: number): number[][] {
  const adj: number[][] = cluster.map(() => []);
  for (let i = 0; i < cluster.length; i++) {
    for (let j = i + 1; j < cluster.length; j++) {
      const a = cluster[i]!;
      const b = cluster[j]!;
      const gap = Math.abs(a.top - b.top);
      const threshold = a.isCompact && b.isCompact ? CHIP_COLLISION_GAP_PX : CASCADE_MIN_TOP_GAP_PX;
      // Back to back, a page starts where the one before ends, clear of its header.
      if (isRunningAt(a, b) && fallsShortOf(gap, threshold * zoom)) {
        adj[i]!.push(j);
        adj[j]!.push(i);
      }
    }
  }

  const seen = new Array<boolean>(cluster.length).fill(false);
  const components: number[][] = [];
  for (let i = 0; i < cluster.length; i++) {
    if (seen[i]) continue;
    const stack = [i];
    const members: number[] = [];
    seen[i] = true;
    while (stack.length > 0) {
      const v = stack.pop()!;
      members.push(v);
      for (const u of adj[v]!) {
        if (!seen[u]) {
          seen[u] = true;
          stack.push(u);
        }
      }
    }
    components.push(members.sort((a, b) => a - b));
  }

  return components;
}

/**
 * Groups raws into transitively connected overlap clusters, so A overlapping B and B overlapping
 * C puts all three together even if A and C don't overlap. The input must be sorted by `top`.
 */
function groupIntoClusters(raws: RawBlock[]): RawBlock[][] {
  const clusters: RawBlock[][] = [];
  let current: RawBlock[] = [];
  let currentEnd = Number.NEGATIVE_INFINITY;

  for (const raw of raws) {
    const start = raw.visualStart.getTime();
    const end = raw.overlapEnd.getTime();
    if (start >= currentEnd && current.length > 0) {
      clusters.push(current);
      current = [];
      currentEnd = Number.NEGATIVE_INFINITY;
    }
    current.push(raw);
    if (end > currentEnd) currentEnd = end;
  }
  if (current.length > 0) clusters.push(current);
  return clusters;
}

/** Whether `earlier`, ordered before `raw`, is still running when `raw` starts. */
function isRunningAt(earlier: RawBlock, raw: RawBlock): boolean {
  return earlier.overlapEnd.getTime() > raw.visualStart.getTime();
}

/**
 * Each page's depth, one past the deepest page still running when it starts; parallel to
 * `cluster`. The page paints over everything running, so its title can't be covered.
 */
function cascadeDepths(cluster: RawBlock[]): number[] {
  const depths: number[] = [];
  cluster.forEach((raw, i) => {
    let depth = 0;
    for (let j = 0; j < i; j++) {
      if (isRunningAt(cluster[j]!, raw)) depth = Math.max(depth, depths[j]! + 1);
    }
    depths.push(depth);
  });

  return depths;
}

/** `cascadeDepths` for whole collision components, which share one indent: one past the deepest
 *  earlier component running when any member starts. Parallel to `components`. */
function componentIndents(cluster: RawBlock[], components: number[][]): number[] {
  const indentOf = new Map<number, number>();
  return components.map((component) => {
    let indent = 0;
    for (const m of component) {
      for (const [j, placed] of indentOf) {
        if (isRunningAt(cluster[j]!, cluster[m]!)) indent = Math.max(indent, placed + 1);
      }
    }
    for (const m of component) indentOf.set(m, indent);

    return indent;
  });
}

interface RawBlock {
  endDate: Date;
  height: number;
  isContinuationAfter: boolean;
  isContinuationBefore: boolean;
  isCompact: boolean;
  /** Visual end, which can differ from endDate for compact blocks; overlap is decided on it. */
  overlapEnd: Date;
  /** Clamped to the day's grid boundary. */
  visualStart: Date;
  page: PageSummary;
  startDate: Date;
  top: number;
}

/**
 * The one order the layout reads pages in: top, start, longer first, then `compareStable`. Depth
 * and the collision components both read it, so they can't disagree on a tie.
 */
function compareRawOrder(a: RawBlock, b: RawBlock): number {
  return (
    a.top - b.top ||
    a.startDate.getTime() - b.startDate.getTime() ||
    b.overlapEnd.getTime() - a.overlapEnd.getTime() ||
    compareStable(a.page, b.page)
  );
}

/** Which pages of a split slot stay when it can't hold them all: the page owning the most time,
 *  so a long page is never the one squeezed out by a short one. */
function compareKeepOrder(a: RawBlock, b: RawBlock): number {
  const lengthA = a.overlapEnd.getTime() - a.visualStart.getTime();
  const lengthB = b.overlapEnd.getTime() - b.visualStart.getTime();

  return (
    lengthB - lengthA || a.startDate.getTime() - b.startDate.getTime() || compareRawOrder(a, b)
  );
}

/**
 * The tiebreak for pages alike in time: title, then a real page ahead of a repeating occurrence,
 * then id.
 *
 * Title outranks id because completing an occurrence swaps the page for a done clone with a
 * fresh uuid, and an id-first tiebreak would re-decide which of two same-start events hosts the
 * slot, visibly swapping the pair. A page moved onto a date its own series repeats on shares that
 * occurrence's title and time, so without the occurrence rank a random id chose which one folded.
 */
function compareStable(a: PageSummary, b: PageSummary): number {
  return (
    a.title.localeCompare(b.title) ||
    Number("originalDate" in a) - Number("originalDate" in b) ||
    a.id.localeCompare(b.id)
  );
}

/**
 * Instants by page object. A page's row is replaced when it changes, never edited, so what it
 * parses to holds for the object's life and a week step parses only pages it hasn't drawn. The
 * mapping from wall-clock to instant depends on the local zone, so a zone change drops them all.
 */
let instants = new WeakMap<PageSummary, Map<string, Date>>();
let instantsZone: string | null = null;

/** Called once per layout pass: reading the zone builds a formatter, too slow to do per block. */
function checkZone(): void {
  const zone = getLocalTimezone();
  if (zone === instantsZone) return;
  instants = new WeakMap();
  instantsZone = zone;
}

/** Told about a page the calendar leaves off because its zone can't be resolved. Core has no
 *  logger, so the app registers one at startup and the page's id reaches its log. */
export type UnplaceablePageReporter = (pageId: string, zone: string | null, cause: unknown) => void;

let reportUnplaceable: UnplaceablePageReporter = () => {};

/** Pages already reported, by object for the same reason as `instants`: every layout pass skips
 *  the page again, and one line per page is the useful trace. */
let reported = new WeakSet<PageSummary>();

export function setUnplaceablePageReporter(report: UnplaceablePageReporter): void {
  reportUnplaceable = report;
  reported = new WeakSet();
}

function noteUnplaceable(page: PageSummary, cause: unknown): void {
  if (reported.has(page)) return;

  reported.add(page);
  reportUnplaceable(page.id, page.timezone ?? null, cause);
}

/**
 * A timed block's wall-clock string as its grid Date. Native pages float and parse as-is. A
 * synced (locked) event is absolute: its source-zone wall clock resolves to an instant that
 * `timeToY` reads in the viewer's zone, so a 3pm PT event sits at 6pm for an ET viewer. Detached
 * pages float again, so the gate is `scheduleLocked`, not sync provenance.
 */
function resolveBlockInstant(page: PageSummary, iso: string): Date {
  let held = instants.get(page);
  const hit = held?.get(iso);
  if (hit) return hit;
  const at =
    page.scheduleLocked && page.timezone ? resolveSyncedInstant(iso, page.timezone) : parseISO(iso);
  if (!held) {
    held = new Map();
    instants.set(page, held);
  }
  held.set(iso, at);
  return at;
}

function buildRawBlock(
  page: PageSummary,
  dayStart: Date,
  dayEnd: Date,
  metrics: CalendarMetrics
): RawBlock {
  const realStart = resolveBlockInstant(page, page.scheduledStart!);
  const hasExplicitEnd = !!page.scheduledEnd;
  const realEnd = hasExplicitEnd ? resolveBlockInstant(page, page.scheduledEnd!) : realStart;

  const durationMinutes = hasExplicitEnd ? clockMinutesBetween(realStart, realEnd) : 0;

  const isContinuationBefore = realStart < dayStart;
  const isContinuationAfter = hasExplicitEnd && durationMinutes > 0 && realEnd >= dayEnd;

  const visualStart = isContinuationBefore ? dayStart : realStart;
  const visualEnd = isContinuationAfter ? dayEnd : realEnd;

  const startY = timeToY(visualStart, metrics.hourHeight);
  const visualDurationMin = Math.max(
    MIN_TIMED_MINUTES,
    Math.ceil(Math.max(durationMinutes, 0) / MIN_TIMED_MINUTES) * MIN_TIMED_MINUTES
  );
  const heightFromDuration = (visualDurationMin / 60) * metrics.hourHeight;
  // Not `metrics.gridHeight`: that is the collapse-remapped total, smaller with bands collapsed,
  // and would squash end-of-day events to the height floor.
  const rawGridHeight = metrics.hourHeight * VISIBLE_HOURS;
  let endY: number;
  if (isContinuationAfter) {
    endY = rawGridHeight;
  } else if (isContinuationBefore) {
    endY = timeToY(visualEnd, metrics.hourHeight);
  } else {
    endY = Math.min(rawGridHeight, startY + heightFromDuration);
  }
  const height = Math.max(endY - startY, metrics.compactBlockHeight);
  // A floored block starting in the day's last minutes rises to stay on the grid.
  const top = Math.min(startY, rawGridHeight - height);
  const isCompact = !isContinuationAfter && fallsShortOf(height, metrics.stackedBlockMinHeight);
  // Overlap is decided in time, so a floored block claims the minutes its height covers, or a
  // 9:00 reminder drawn 24 minutes tall would sit on a 9:15 event.
  // A page carried over from the day before claims only what's left of it.
  const remainingMin = isContinuationBefore
    ? clockMinutesBetween(visualStart, realEnd)
    : visualDurationMin;
  const overlapMin = Math.max(remainingMin, (height / metrics.hourHeight) * 60);
  const overlapEnd = isContinuationAfter ? visualEnd : addClockMinutes(visualStart, overlapMin);

  return {
    endDate: realEnd,
    height,
    isCompact,
    isContinuationAfter,
    isContinuationBefore,
    overlapEnd,
    page,
    startDate: realStart,
    top,
    visualStart,
  };
}
