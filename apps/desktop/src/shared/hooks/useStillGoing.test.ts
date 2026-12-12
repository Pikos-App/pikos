import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { STILL_GOING_AFTER_MS, useStillGoing } from "./useStillGoing";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("useStillGoing", () => {
  it("says nothing before the work has run its few seconds, then says it's still going", async () => {
    const { result } = renderHook(() => useStillGoing(true));

    await act(() => vi.advanceTimersByTime(STILL_GOING_AFTER_MS - 1));
    expect(result.current).toBe(false);
    await act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBe(true);
  });

  it("never says it when nothing is running", async () => {
    const { result } = renderHook(() => useStillGoing(false));

    await act(() => vi.advanceTimersByTime(STILL_GOING_AFTER_MS * 2));
    expect(result.current).toBe(false);
  });

  it("starts the count again for the next run, rather than carrying the last one's", async () => {
    const { rerender, result } = renderHook(({ working }) => useStillGoing(working), {
      initialProps: { working: true },
    });
    await act(() => vi.advanceTimersByTime(STILL_GOING_AFTER_MS));

    rerender({ working: false });
    expect(result.current).toBe(false);

    rerender({ working: true });
    expect(result.current).toBe(false);
    await act(() => vi.advanceTimersByTime(STILL_GOING_AFTER_MS));
    expect(result.current).toBe(true);
  });

  it("stops its timer when the work ends early", () => {
    const { rerender } = renderHook(({ working }) => useStillGoing(working), {
      initialProps: { working: true },
    });

    rerender({ working: false });
    expect(vi.getTimerCount()).toBe(0);
  });
});
