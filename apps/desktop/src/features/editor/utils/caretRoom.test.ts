import { describe, expect, it } from "vitest";

import { caretRoomScroll } from "./caretRoom";

// A 900px pane whose top edge sits 100px down the window, so its bottom is at 1000.
const pane = { bottom: 1000, height: 900 };

describe("caretRoomScroll", () => {
  // qa: EDIT-33:2
  it("scrolls the line being typed up to a third of the pane above the bottom edge", () => {
    expect(caretRoomScroll(980, pane)).toBe(280);
    expect(caretRoomScroll(1040, pane)).toBe(340);
  });

  it("leaves a line already a third or more above the bottom edge where it is", () => {
    expect(caretRoomScroll(700, pane)).toBe(0);
    expect(caretRoomScroll(300, pane)).toBe(0);
  });
});
