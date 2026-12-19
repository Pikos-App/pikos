import { afterEach, describe, expect, it, vi } from "vitest";

import { pingNowDot } from "./nowPing";

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

function runFrames() {
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
}

describe("pingNowDot", () => {
  it("sends the ripple out of the now dot a frame later", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    const dot = document.createElement("span");
    dot.setAttribute("data-now-dot", "");
    document.body.append(dot);

    pingNowDot();
    expect(dot.classList.contains("animate-now-ping")).toBe(false);

    frames[0]!(0);
    expect(dot.classList.contains("animate-now-ping")).toBe(true);
  });

  it("restarts a ripple already running", () => {
    runFrames();
    const dot = document.createElement("span");
    dot.setAttribute("data-now-dot", "");
    dot.classList.add("animate-now-ping");
    document.body.append(dot);
    const removed = vi.spyOn(dot.classList, "remove");

    pingNowDot();

    expect(removed).toHaveBeenCalledWith("animate-now-ping");
    expect(dot.classList.contains("animate-now-ping")).toBe(true);
  });

  it("does nothing when no week in view draws a now dot", () => {
    runFrames();
    expect(() => pingNowDot()).not.toThrow();
  });
});
