import type { CollapseGeometry } from "@pikos/core";
import { formatTimeRange, mapYToDate } from "@pikos/core";
import { useRef, useState } from "react";

import { DROP_WHEN_FLIP_PX, dropWhenLabel } from "../utils/dropWhen";

export interface GhostContent {
  folderColor: string | undefined;
  height: number;
  isCompact: boolean;
  isDone: boolean;
  title: string;
}

export interface UseDragGhostOptions {
  days: Date[];
  geometry: CollapseGeometry;
  dayColumnsRef: React.RefObject<HTMLDivElement | null>;
}

export interface UseDragGhostResult {
  ghostContent: GhostContent | null;
  setGhostContent: (next: GhostContent | null) => void;
  ghostRefCallback: (el: HTMLDivElement | null) => void;
  ghostTimeLabelRefCallback: (el: HTMLParagraphElement | null) => void;
  ghostWhenRefCallback: (el: HTMLSpanElement | null) => void;
  positionGhost: (dayIndex: number, top: number, height: number) => void;
  showGhost: () => void;
  hideGhost: () => void;
  /** Record the initial position before the render that mounts the ghost; the ref callback applies it. */
  queueInitialPosition: (dayIndex: number, top: number, height: number) => void;
}

/**
 * Shared drag-ghost overlay: content state plus imperative DOM ops invoked from each drag
 * hook's mousemove. Refs aren't exposed in the result: react-compiler treats hook outputs as
 * immutable, so mutating refs read off them fails lint.
 */
export function useDragGhost({
  dayColumnsRef,
  days,
  geometry,
}: UseDragGhostOptions): UseDragGhostResult {
  const [ghostContent, setGhostContent] = useState<GhostContent | null>(null);
  const ghostElRef = useRef<HTMLDivElement | null>(null);
  const ghostTimeLabelRef = useRef<HTMLParagraphElement | null>(null);
  const ghostWhenRef = useRef<HTMLSpanElement | null>(null);
  const pendingPositionRef = useRef<{
    dayIndex: number;
    top: number;
    height: number;
  } | null>(null);

  function positionGhost(dayIndex: number, top: number, height: number) {
    const el = ghostElRef.current;
    const cols = dayColumnsRef.current;
    if (!el || !cols) return;
    const colW = cols.clientWidth / days.length;
    el.style.left = `${dayIndex * colW + 2}px`;
    el.style.top = `${top}px`;
    el.style.width = `${colW - 4}px`;
    el.style.height = `${height}px`;
    const day = days[dayIndex];
    if (!day) return;

    const start = mapYToDate(top, day, geometry);
    if (ghostTimeLabelRef.current) {
      ghostTimeLabelRef.current.textContent = formatTimeRange(
        start,
        mapYToDate(top + height, day, geometry)
      );
    }
    const when = ghostWhenRef.current;
    if (when) {
      when.textContent = dropWhenLabel(start);
      when.toggleAttribute("data-below", top < DROP_WHEN_FLIP_PX);
    }
  }

  function hideGhost() {
    if (ghostElRef.current) ghostElRef.current.style.display = "none";
  }

  function showGhost() {
    if (ghostElRef.current) ghostElRef.current.style.display = "";
  }

  function queueInitialPosition(dayIndex: number, top: number, height: number) {
    pendingPositionRef.current = { dayIndex, height, top };
  }

  function ghostRefCallback(el: HTMLDivElement | null) {
    ghostElRef.current = el;
    if (!el) return;

    const pending = pendingPositionRef.current;
    if (pending) {
      positionGhost(pending.dayIndex, pending.top, pending.height);
      pendingPositionRef.current = null;
      return;
    }

    // Unpositioned, it would draw in the first column until the next positionGhost.
    hideGhost();
  }

  function ghostTimeLabelRefCallback(el: HTMLParagraphElement | null) {
    ghostTimeLabelRef.current = el;
  }

  function ghostWhenRefCallback(el: HTMLSpanElement | null) {
    ghostWhenRef.current = el;
  }

  return {
    ghostContent,
    ghostRefCallback,
    ghostTimeLabelRefCallback,
    ghostWhenRefCallback,
    hideGhost,
    positionGhost,
    queueInitialPosition,
    setGhostContent,
    showGhost,
  };
}
