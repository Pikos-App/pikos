import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";

import { findDocMatches } from "./textSearch";

export interface PosRange {
  from: number;
  to: number;
}

/** In CSS pixels from the top of the window. */
export interface VerticalSpan {
  top: number;
  bottom: number;
}

/**
 * Only matches inside `range` are decorated, plus the active one wherever it is: decorating every
 * match of a common word on a long page took seconds per letter.
 */
export interface FindParams {
  query: string;
  activeIndex: number;
  /** The active match flashes once, as it does when a search result opens the page at it. */
  flash: boolean;
  range: PosRange;
}

export const WHOLE_DOC: PosRange = { from: 0, to: Number.POSITIVE_INFINITY };

const VIEWPORT_MARGIN = 2_000;

export const findPluginKey = new PluginKey("findContentPopover");

let cached: { doc: PmNode | null; query: string; starts: number[] } = {
  doc: null,
  query: "",
  starts: [],
};

export function docMatches(doc: PmNode, query: string): number[] {
  const isCached = cached.doc === doc && cached.query === query;
  if (!isCached) cached = { doc, query, starts: findDocMatches(doc, query) };

  return cached.starts;
}

/** Of `parent`'s element children, stacked top to bottom, the first whose bottom is below `y`. */
function firstEndingBelow(parent: Element, y: number): Element | undefined {
  const children = parent.children;
  let lo = 0;
  let hi = children.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const bottom = children[mid]?.getBoundingClientRect().bottom ?? y;
    if (bottom <= y) lo = mid + 1;
    else hi = mid;
  }

  return children[lo];
}

/**
 * The textblock at height `y`, or the first below it, found by halving each level's blocks.
 * Not `posAtCoords`: it hit-tests, and WebKit's hit test visits every top-level block, which on a
 * long page of short lines costs Find tens of milliseconds a letter.
 */
function textblockAt(view: EditorView, y: number): Element | null {
  let el: Element = view.dom;
  for (let child = firstEndingBelow(el, y); child; child = firstEndingBelow(el, y)) {
    el = child;
    const isTextblock = view.state.doc.resolve(view.posAtDOM(el, 0)).parent.isTextblock;
    if (isTextblock) break;
  }

  return el === view.dom ? null : el;
}

/** The document on screen, where `box` is the part of the window it scrolls in. */
export function viewportRange(view: EditorView, box: VerticalSpan | null): PosRange | null {
  if (!box) return null;

  const contentBottom = view.dom.getBoundingClientRect().bottom;
  const top = textblockAt(view, box.top);
  const bottom = textblockAt(view, Math.min(box.bottom, contentBottom - 1));
  if (!top || !bottom) return null;

  return { from: view.posAtDOM(top, 0), to: view.posAtDOM(bottom, bottom.childNodes.length) };
}

/** The viewport plus a margin, or a viewport's span around `target` when it is off screen. */
export function decoratedRange(
  view: EditorView,
  box: VerticalSpan | null,
  target?: number
): PosRange {
  const viewport = viewportRange(view, box);
  if (!viewport) return WHOLE_DOC;

  const span = viewport.to - viewport.from;
  const isOffScreen = target !== undefined && (target < viewport.from || target > viewport.to);
  const around = isOffScreen ? { from: target - span, to: target + span } : viewport;

  return { from: around.from - VIEWPORT_MARGIN, to: around.to + VIEWPORT_MARGIN };
}

function firstAtOrAfter(starts: number[], pos: number): number {
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((starts[mid] ?? pos) < pos) lo = mid + 1;
    else hi = mid;
  }

  return lo;
}

function matchDecoration(from: number, length: number, look: "plain" | "active" | "flash") {
  const cls = {
    active: "find-match find-match-active",
    flash: "find-match find-match-active find-match-flash",
    plain: "find-match",
  }[look];
  return Decoration.inline(from, from + length, { class: cls });
}

/** What Find looks for when a search opens the page: the searched words as typed if the page holds
 *  them together, or else the first of them it holds, since search matches words apart. */
export function wordsToFind(doc: PmNode, searched: string): string {
  const phrase = searched.trim();
  if (docMatches(doc, phrase).length > 0) return phrase;

  const word = phrase.split(/\s+/).find((w) => docMatches(doc, w).length > 0);
  return word ?? phrase;
}

function buildDecorations(
  doc: PmNode,
  { activeIndex, flash, query, range }: FindParams
): DecorationSet {
  const starts = docMatches(doc, query);
  if (starts.length === 0) return DecorationSet.empty;

  const active = activeIndex % starts.length;
  const activeStart = starts[active] ?? 0;
  const activeLook = flash ? "flash" : "active";
  const lookOf = (index: number) => (index === active ? activeLook : "plain");
  const first = firstAtOrAfter(starts, range.from);
  const decos: Decoration[] = [];
  let last = first;
  for (let start = starts[last]; start !== undefined && start < range.to; start = starts[++last]) {
    decos.push(matchDecoration(start, query.length, lookOf(last)));
  }

  if (active < first) decos.unshift(matchDecoration(activeStart, query.length, activeLook));
  else if (active >= last) decos.push(matchDecoration(activeStart, query.length, activeLook));

  return DecorationSet.create(doc, decos);
}

/** Reads `paramsRef` on every redraw; a caller changes it, then dispatches an empty transaction. */
export function createFindPlugin(paramsRef: { readonly current: FindParams }): Plugin {
  return new Plugin({
    key: findPluginKey,
    props: {
      decorations(state) {
        return buildDecorations(state.doc, paramsRef.current);
      },
    },
  });
}
