import { afterEach, describe, expect, it, vi } from "vitest";

import { followWindowFocus } from "./windowFocus";

function isMarkedInactive() {
  return document.documentElement.hasAttribute("data-window-inactive");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("followWindowFocus", () => {
  it("marks the window inactive while it is in the background and clears it in front", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const stop = followWindowFocus();

    expect(isMarkedInactive()).toBe(false);

    window.dispatchEvent(new Event("blur"));
    expect(isMarkedInactive()).toBe(true);

    window.dispatchEvent(new Event("focus"));
    expect(isMarkedInactive()).toBe(false);

    stop();
  });

  it("starts inactive when the window opens behind another", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    const stop = followWindowFocus();

    expect(isMarkedInactive()).toBe(true);

    stop();
    expect(isMarkedInactive()).toBe(false);
  });
});
