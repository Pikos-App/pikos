import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { waitEnded } from "@/shared/timings";

import { useSwitchViewTiming } from "./useSwitchViewTiming";

vi.mock("@/shared/timings", () => ({ waitEnded: vi.fn() }));

function renderTiming(viewId: string, isDrawn: boolean) {
  return renderHook((props) => useSwitchViewTiming(props.viewId, props.isDrawn), {
    initialProps: { isDrawn, viewId },
  });
}

describe("useSwitchViewTiming", () => {
  beforeEach(() => vi.mocked(waitEnded).mockClear());

  it("ends the wait once, when the new view's list is drawn", () => {
    const { rerender } = renderTiming("today", true);
    rerender({ isDrawn: false, viewId: "inbox" });
    expect(waitEnded).not.toHaveBeenCalled();

    rerender({ isDrawn: true, viewId: "inbox" });
    rerender({ isDrawn: true, viewId: "inbox" });
    expect(waitEnded).toHaveBeenCalledExactlyOnceWith("switch view");
  });

  it("ends nothing for a list that has only just opened", () => {
    const { rerender } = renderTiming("today", false);
    rerender({ isDrawn: true, viewId: "today" });
    expect(waitEnded).not.toHaveBeenCalled();
  });
});
