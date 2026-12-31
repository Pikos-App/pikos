import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  captureListMotion,
  COPY_FADE_MS,
  COPY_FADE_REDUCED_MS,
  COPY_HOLD_MS,
  GLIDE_ACROSS_MS,
  GLIDE_MS,
  planGlides,
  playListMotion,
  registerListMotion,
  RETURN_MS,
  type RowBox,
  SUN_MS,
  translateY,
} from "./listMotion";

const VIEW = "inbox|manual";
const elementProto = Element.prototype as unknown as Record<string, unknown>;
const ROW_HEIGHT = 40;

function box(top: number, section = ""): RowBox {
  return { height: ROW_HEIGHT, isPage: true, section, top };
}

describe("planGlides", () => {
  const noOffset = () => 0;

  it("glides a row that moved within its section from its old place", () => {
    const plan = planGlides(new Map([["b", box(40)]]), new Map([["b", box(0)]]), 600, noOffset);

    expect(plan).toEqual({
      arrived: [],
      changed: true,
      glides: [{ duration: GLIDE_MS, from: 40, key: "b" }],
    });
  });

  it("takes a little longer for a row that crossed into another section", () => {
    const plan = planGlides(
      new Map([["b", box(40, "today")]]),
      new Map([["b", box(200, "tomorrow")]]),
      600,
      noOffset
    );

    expect(plan.glides).toEqual([{ duration: GLIDE_ACROSS_MS, from: -160, key: "b" }]);
  });

  it("starts a row still gliding from where it is on screen", () => {
    const plan = planGlides(new Map([["b", box(40)]]), new Map([["b", box(0)]]), 600, () => 12);

    expect(plan.glides[0]?.from).toBe(52);
  });

  it("lets a row jump when its old or new place is off screen", () => {
    const plan = planGlides(
      new Map([
        ["above", box(-100)],
        ["below", box(500)],
      ]),
      new Map([
        ["above", box(20)],
        ["below", box(700)],
      ]),
      600,
      noOffset
    );

    expect(plan.glides.map((g) => g.from)).toEqual([null, null]);
  });

  it("leaves a row it is told to except where the edit put it", () => {
    const plan = planGlides(
      new Map([["dropped", box(0)]]),
      new Map([["dropped", box(80)]]),
      600,
      noOffset,
      new Set(["dropped"])
    );

    expect(plan.glides).toEqual([{ duration: GLIDE_MS, from: null, key: "dropped" }]);
  });

  it("reports rows the edit brought in and rows it took out", () => {
    const left = planGlides(new Map([["a", box(0)]]), new Map(), 600, noOffset);
    const arrived = planGlides(new Map(), new Map([["a", box(0)]]), 600, noOffset);

    expect(left.changed).toBe(true);
    expect(arrived).toMatchObject({ arrived: ["a"], changed: true });
  });

  it("finds nothing changed when no row moved, came or went", () => {
    const rows = new Map([["a", box(0)]]);

    expect(planGlides(rows, new Map([["a", box(0.2)]]), 600, noOffset).changed).toBe(false);
  });
});

describe("translateY", () => {
  it.each([
    ["none", 0],
    ["6px", 0],
    ["0px 12.5px", 12.5],
    ["0px -4px", -4],
  ])("reads %s as %d", (value, y) => {
    expect(translateY(value)).toBe(y);
  });
});

interface FakeAnimation {
  element: Element;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  playState: AnimationPlayState;
  cancel: () => void;
  addEventListener: (type: string, listener: () => void) => void;
  finish: () => void;
}

/** A list in jsdom: rows placed by hand, `element.animate` and the animated style faked. */
function makeList() {
  const scroller = document.createElement("div");
  const rows = document.createElement("div");
  const copies = document.createElement("div");
  rows.append(copies);
  scroller.append(rows);
  document.body.append(scroller);
  Object.defineProperty(scroller, "clientHeight", { value: 600 });

  const tops = new Map<Element, number>();
  const offsets = new Map<Element, number>();
  const animations: FakeAnimation[] = [];

  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = (tops.get(this) ?? 0) + (offsets.get(this) ?? 0);
    return { bottom: top + ROW_HEIGHT, height: ROW_HEIGHT, top } as DOMRect;
  });
  vi.spyOn(window, "getComputedStyle").mockImplementation(
    (el: Element) =>
      ({
        getPropertyValue: (name: string) =>
          name === "translate" && offsets.has(el) ? `0px ${offsets.get(el)}px` : "none",
      }) as CSSStyleDeclaration
  );
  // jsdom has no Web Animations; an index signature keeps unbound-method from reading the slot.
  elementProto["animate"] = function (
    this: Element,
    keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
    options?: number | KeyframeAnimationOptions
  ) {
    const listeners = new Map<string, () => void>();
    const animation: FakeAnimation = {
      addEventListener: (type, listener) => listeners.set(type, listener),
      cancel: () => {
        animation.playState = "idle";
        listeners.get("cancel")?.();
      },
      element: this,
      finish: () => {
        animation.playState = "finished";
        listeners.get("finish")?.();
      },
      keyframes: keyframes as Keyframe[],
      options: options as KeyframeAnimationOptions,
      playState: "running",
    };
    animations.push(animation);
    return animation as unknown as Animation;
  };

  const kept = new Map<string, Element>();
  function setRows(spec: [key: string, top: number, kind?: string][]) {
    for (const child of [...rows.children]) if (child !== copies) child.remove();
    for (const [key, top, kind = "page"] of spec) {
      const existing = kept.get(key);
      const el = existing ?? document.createElement("div");
      kept.set(key, el);
      el.setAttribute("data-row-key", key);
      el.setAttribute("data-row-kind", kind);
      if (!existing) {
        el.innerHTML = `<div data-page-id="${key}" data-page-list-item><button class="task-checkbox" style="border-color: red"></button>${key}</div>`;
      }
      rows.append(el);
      tops.set(el, top);
    }
  }

  function rowOf(key: string): HTMLElement {
    return rows.querySelector<HTMLElement>(`[data-row-key="${key}"]`)!;
  }

  const unregister = registerListMotion({ copies, rows, scroller });
  return {
    animations,
    copies,
    glidesOf: (key: string) =>
      animations.filter((a) => a.element === rowOf(key) && "translate" in (a.keyframes[0] ?? {})),
    offsets,
    rowOf,
    setRows,
    unregister,
  };
}

function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: reduce }))
  );
}

describe("list motion in the list", () => {
  let list: ReturnType<typeof makeList>;

  beforeEach(() => {
    stubReducedMotion(false);
    list = makeList();
    list.setRows([
      ["a", 0],
      ["b", 40],
      ["c", 80],
      ["d", 120],
    ]);
    playListMotion(VIEW);
  });

  afterEach(() => {
    list.unregister();
    document.body.replaceChildren();
    delete elementProto["animate"];
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("leaves a ticked copy where the row was and glides the rows below up", () => {
    captureListMotion({ ticked: ["b"] });
    list.setRows([
      ["a", 0],
      ["c", 40],
      ["d", 80],
    ]);
    playListMotion(VIEW);

    expect(list.glidesOf("a")).toHaveLength(0);
    expect(list.glidesOf("c")[0]?.keyframes[0]).toEqual({ translate: "0 40px" });
    expect(list.glidesOf("d")[0]?.options).toMatchObject({
      delay: COPY_HOLD_MS,
      duration: GLIDE_MS,
      fill: "backwards",
    });

    const copy = list.copies.querySelector<HTMLElement>("[data-tick-copy]")!;
    expect(copy).toHaveAttribute("aria-hidden", "true");
    expect([...copy.children].filter((el) => !(el as HTMLElement).inert)).toEqual([
      copy.querySelector("[data-untick]"),
    ]);
    expect(copy.style.pointerEvents).toBe("none");
    expect(copy.style.transform).toBe("translateY(40px)");
    expect(copy.querySelector("[data-page-id], [data-page-list-item], [data-row-key]")).toBeNull();
    expect(copy.querySelector(".task-checkbox")).toHaveAttribute("data-checked");
    expect(copy.querySelector(".task-checkbox")).toHaveAttribute("data-ticking");

    const fade = list.animations.find((a) => a.element === copy);
    expect(fade?.options).toMatchObject({ delay: COPY_HOLD_MS, duration: COPY_FADE_MS });
    fade?.finish();
    expect(copy.isConnected).toBe(false);
  });

  it("draws the ticked copy on the list's ground, so the row gliding up passes under it", () => {
    captureListMotion({ ticked: ["b"] });
    list.setRows([
      ["a", 0],
      ["c", 40],
    ]);
    playListMotion(VIEW);

    const copy = list.copies.querySelector<HTMLElement>("[data-tick-copy]")!;
    expect(copy.style.backgroundColor).toBe("var(--surface-content)");
  });

  it("adds a second tick's glide to the first, so each row keeps a hold of its own", () => {
    captureListMotion({ ticked: ["a"] });
    list.setRows([
      ["b", 0],
      ["c", 40],
      ["d", 80],
    ]);
    playListMotion(VIEW);
    list.offsets.set(list.rowOf("d"), 40);
    list.offsets.set(list.rowOf("c"), 40);

    captureListMotion({ ticked: ["c"] });
    list.setRows([
      ["b", 0],
      ["d", 40],
    ]);
    playListMotion(VIEW);

    const glides = list.glidesOf("d");
    expect(glides.map((g) => g.playState)).toEqual(["running", "running"]);
    expect(glides.map((g) => g.keyframes[0])).toEqual([
      { translate: "0 40px" },
      { translate: "0 40px" },
    ]);
    expect(glides[1]?.options).toMatchObject({ composite: "add", delay: COPY_HOLD_MS });
    const copies = list.copies.querySelectorAll<HTMLElement>("[data-tick-copy]");
    expect(copies).toHaveLength(2);
    expect(copies[1]?.style.transform).toBe("translateY(80px)");
  });

  it("takes a tick back from a click on the held copy's box, and the row is back at once", () => {
    vi.useFakeTimers();
    const onUntick = vi.fn();
    const tickB = () => {
      captureListMotion({ ticked: ["b"] });
      list.setRows([
        ["a", 0],
        ["c", 40],
      ]);
      playListMotion(VIEW, undefined, onUntick);
    };
    tickB();
    list.copies.querySelector<HTMLElement>("[data-untick]")?.click();

    expect(onUntick).toHaveBeenCalledExactlyOnceWith("b");
    expect(list.copies.children).toHaveLength(0);

    list.setRows([
      ["a", 0],
      ["b", 40],
      ["c", 80],
    ]);
    tickB();
    vi.advanceTimersByTime(COPY_HOLD_MS);
    expect(list.copies.querySelector("[data-untick]")).toBeNull();
    vi.useRealTimers();
  });

  it("shows an undone row in full, without the copy it left", () => {
    captureListMotion({ ticked: ["b"] });
    list.setRows([["a", 0]]);
    playListMotion(VIEW);
    captureListMotion({ isRestoring: true });
    list.setRows([
      ["a", 0],
      ["b", 40],
    ]);
    playListMotion(VIEW);

    expect(list.copies.children).toHaveLength(0);
    expect(list.animations.filter((a) => a.element === list.rowOf("b"))).toHaveLength(0);
  });

  it("ticks a repeating page that keeps its place and only takes its next date", () => {
    const note = vi.fn(() => "Back tomorrow");
    captureListMotion({ ticked: ["b"] });
    list.rowOf("b").append("Tomorrow");
    playListMotion(VIEW, note);

    const copy = list.copies.querySelector<HTMLElement>("[data-tick-copy]");
    expect(copy?.textContent).toBe("b");
    expect(note).not.toHaveBeenCalled();
  });

  it("holds a header that leaves with the last page under it", () => {
    list.setRows([
      ["overdue", 0, "section-header"],
      ["a", 40],
      ["today", 80, "section-header"],
      ["b", 120],
    ]);
    captureListMotion({ ticked: ["a"] });
    list.setRows([
      ["today", 0, "section-header"],
      ["b", 40],
    ]);
    playListMotion(VIEW);

    const held = [...list.copies.children].map((c) => (c as HTMLElement).dataset["tickCopy"]);
    expect(held).toEqual(["a", "overdue"]);
  });

  it("keeps both copies when a second tick lands before the first one's render", () => {
    captureListMotion({ ticked: ["a"] });
    captureListMotion({ ticked: ["b"] });
    list.setRows([
      ["c", 0],
      ["d", 40],
    ]);
    playListMotion(VIEW);

    expect(list.copies.querySelectorAll("[data-tick-copy]")).toHaveLength(2);
    expect(list.glidesOf("c")[0]?.keyframes[0]).toEqual({ translate: "0 80px" });
  });

  it("waits through a render that moved nothing for the one that carries the edit", () => {
    captureListMotion();
    playListMotion(VIEW);
    list.setRows([
      ["a", 0],
      ["c", 40],
      ["d", 80],
    ]);
    playListMotion(VIEW);

    expect(list.glidesOf("c")).toHaveLength(1);
  });

  it("stays still when the edit lands in another view, and clears the copies", () => {
    captureListMotion({ ticked: ["b"] });
    list.setRows([["x", 0]]);
    playListMotion("today|manual");

    expect(list.animations).toHaveLength(0);
    expect(list.copies.children).toHaveLength(0);
  });

  it("does nothing on a render no edit asked for", () => {
    list.setRows([
      ["b", 0],
      ["a", 40],
    ]);
    playListMotion(VIEW);

    expect(list.animations).toHaveLength(0);
  });

  it("fades a row an Undo brings back up from half", () => {
    captureListMotion({ isRestoring: true });
    list.setRows([
      ["a", 0],
      ["e", 40],
      ["b", 80],
      ["c", 120],
      ["d", 160],
    ]);
    playListMotion(VIEW);

    const fade = list.animations.find((a) => a.element === list.rowOf("e"));
    expect(fade?.keyframes).toEqual([{ opacity: 0.5 }, { opacity: 1 }]);
    expect(fade?.options).toMatchObject({ duration: RETURN_MS });
    expect(list.glidesOf("b")).toHaveLength(1);
  });

  it("turns the sun in when a tick empties the list", () => {
    captureListMotion({ ticked: ["a", "b", "c", "d"] });
    list.setRows([["empty-state", 0, "empty-state"]]);
    const sun = document.createElement("span");
    sun.setAttribute("data-turns-in", "");
    list.rowOf("empty-state").append(sun);
    playListMotion(VIEW);

    const turn = list.animations.find((a) => a.element === sun);
    expect(turn?.options).toMatchObject({ delay: COPY_HOLD_MS, duration: SUN_MS });
  });

  it("with Reduce Motion, holds the rows as long, then cross-fades the copy as they jump", () => {
    stubReducedMotion(true);
    captureListMotion({ ticked: ["b"] });
    list.setRows([
      ["a", 0],
      ["c", 40],
    ]);
    playListMotion(VIEW);

    const [hold] = list.glidesOf("c");
    expect(hold?.keyframes).toEqual([{ translate: "0 40px" }, { translate: "0 40px" }]);
    expect(hold?.options).toMatchObject({ duration: COPY_HOLD_MS });
    const fade = list.animations.find((a) => a.element.hasAttribute("data-tick-copy"));
    expect(fade?.keyframes).toEqual([{ opacity: 1 }, { opacity: 0 }]);
    expect(fade?.options).toMatchObject({ delay: COPY_HOLD_MS, duration: COPY_FADE_REDUCED_MS });
  });

  it("with Reduce Motion, the sun stays still", () => {
    stubReducedMotion(true);
    captureListMotion({ ticked: ["a", "b", "c", "d"] });
    list.setRows([["empty-state", 0, "empty-state"]]);
    const sun = document.createElement("span");
    sun.setAttribute("data-turns-in", "");
    list.rowOf("empty-state").append(sun);
    playListMotion(VIEW);

    expect(list.animations.some((a) => a.element === sun)).toBe(false);
  });
});
