import { describe, expect, it } from "vitest";

import { scrollByWheel } from "./scrollByWheel";

// jsdom does no layout, so each list is given the heights a browser would measure.
function list(scrollHeight: number, clientHeight: number): HTMLDivElement {
  const node = document.createElement("div");
  Object.defineProperty(node, "scrollHeight", { value: scrollHeight });
  Object.defineProperty(node, "clientHeight", { value: clientHeight });
  return node;
}

function wheel(node: HTMLElement, deltaY: number): WheelEvent {
  const event = new WheelEvent("wheel", { cancelable: true, deltaY });
  node.dispatchEvent(event);
  return event;
}

describe("scrollByWheel", () => {
  it("scrolls a list taller than its box by the wheel's distance, and stops the page scrolling", () => {
    const node = list(400, 192);
    scrollByWheel(node);

    const event = wheel(node, 60);

    expect(node.scrollTop).toBe(60);
    expect(event.defaultPrevented).toBe(true);
  });

  it("leaves a list that fits its box alone, so the wheel reaches whatever is behind it", () => {
    const node = list(120, 192);
    scrollByWheel(node);

    const event = wheel(node, 60);

    expect(node.scrollTop).toBe(0);
    expect(event.defaultPrevented).toBe(false);
  });

  it("stops scrolling the list once React detaches it", () => {
    const node = list(400, 192);
    const detach = scrollByWheel(node);

    detach?.();
    const event = wheel(node, 60);

    expect(node.scrollTop).toBe(0);
    expect(event.defaultPrevented).toBe(false);
  });

  it("does nothing for the null React passes when the list unmounts", () => {
    expect(scrollByWheel(null)).toBeUndefined();
  });
});
