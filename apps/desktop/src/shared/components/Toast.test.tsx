import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Toast } from "./Toast";

interface FakeDrain {
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  currentTime: number | null;
  playState: AnimationPlayState;
  pause: () => void;
  play: () => void;
  cancel: () => void;
  finish: () => void;
  /** Moves the clock on, finishing the drain when a running one reaches its duration. */
  advance: (ms: number) => void;
}

const elementProto = Element.prototype as unknown as Record<string, unknown>;
let drains: FakeDrain[] = [];

beforeEach(() => {
  drains = [];
  // jsdom has no Web Animations.
  elementProto["animate"] = (keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
    const listeners = new Map<string, () => void>();
    const drain: FakeDrain & { addEventListener: (type: string, fn: () => void) => void } = {
      addEventListener: (type, fn) => listeners.set(type, fn),
      advance: (ms) => {
        if (drain.playState !== "running") return;
        drain.currentTime = (drain.currentTime ?? 0) + ms;
        if (drain.currentTime >= Number(options.duration)) drain.finish();
      },
      cancel: () => {
        drain.playState = "idle";
      },
      currentTime: 0,
      finish: () => {
        drain.playState = "finished";
        listeners.get("finish")?.();
      },
      keyframes,
      options,
      pause: () => {
        drain.playState = "paused";
      },
      play: () => {
        drain.playState = "running";
      },
      playState: "running",
    };
    drains.push(drain);
    return drain;
  };
});

afterEach(() => {
  delete elementProto["animate"];
});

function renderToast(onDismiss = vi.fn(), onUndo = vi.fn()) {
  render(
    <Toast
      duration={5000}
      items={[{ action: { label: "Undo", onClick: onUndo }, id: "t1", label: "Deleted “Swim”" }]}
      onDismiss={onDismiss}
    />
  );
  const [drain] = drains;
  return { drain: drain!, onDismiss, onUndo, toast: screen.getByRole("alert") };
}

describe("Toast's countdown", () => {
  it("drains its bar as one animation for the toast's duration", () => {
    const { drain } = renderToast();

    expect(drains).toHaveLength(1);
    expect(drain.keyframes).toEqual([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }]);
    expect(drain.options).toMatchObject({ duration: 5000, easing: "linear" });
  });

  it("dismisses the toast when the countdown runs out", () => {
    const { drain, onDismiss } = renderToast();

    drain.finish();

    expect(onDismiss).toHaveBeenCalledWith("t1");
  });

  it("resets to full and holds while the pointer is over the toast", () => {
    const { drain, toast } = renderToast();
    drain.currentTime = 3200;

    fireEvent.mouseEnter(toast);

    expect(drain).toMatchObject({ currentTime: 0, playState: "paused" });
    fireEvent.mouseLeave(toast);
    expect(drain.playState).toBe("running");
  });

  it("holds while focus is inside, even after the pointer leaves", () => {
    const { drain, toast } = renderToast();

    fireEvent.focus(screen.getByRole("button", { name: "Undo" }));
    fireEvent.mouseEnter(toast);
    fireEvent.mouseLeave(toast);

    expect(drain.playState).toBe("paused");
    fireEvent.blur(screen.getByRole("button", { name: "Undo" }));
    expect(drain.playState).toBe("running");
  });

  it("stops the countdown on Undo, and a second click does nothing", () => {
    const { drain, onDismiss, onUndo } = renderToast();
    const undo = screen.getByRole("button", { name: "Undo" });

    fireEvent.click(undo);
    fireEvent.click(undo);

    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(drain.playState).toBe("idle");
    drain.finish();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("ignores Undo once the countdown has run out", () => {
    const { drain, onUndo } = renderToast();

    drain.finish();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    expect(onUndo).not.toHaveBeenCalled();
  });

  it("counts down again from full when its item is replaced under the same id", () => {
    const onDismiss = vi.fn();
    const firstUndo = vi.fn();
    const moved = (label: string) => ({
      action: { label: "Undo", onClick: firstUndo },
      id: "move:1",
      label,
    });
    const { rerender } = render(
      <Toast duration={5000} items={[moved("“Swim” moved to Feb 1")]} onDismiss={onDismiss} />
    );
    const toast = screen.getByRole("alert");
    const [drain] = drains;
    drain!.advance(3000);

    rerender(
      <Toast duration={5000} items={[moved("“Swim” moved to Feb 2")]} onDismiss={onDismiss} />
    );

    expect(screen.getByRole("alert")).toBe(toast);
    expect(toast).toHaveAccessibleName("“Swim” moved to Feb 2");
    expect(drains).toHaveLength(1);
    expect(drain).toMatchObject({ currentTime: 0, playState: "running" });
    drain!.advance(3000);
    expect(onDismiss).not.toHaveBeenCalled();
    drain!.advance(2000);
    expect(onDismiss).toHaveBeenCalledWith("move:1");
  });

  it("counts down anew when an item comes back under its id after Undo", () => {
    const onDismiss = vi.fn();
    const deleted = () => ({ action: { label: "Undo", onClick: vi.fn() }, id: "t1", label: "x" });
    const { rerender } = render(
      <Toast duration={5000} items={[deleted()]} onDismiss={onDismiss} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    rerender(<Toast duration={5000} items={[deleted()]} onDismiss={onDismiss} />);

    expect(drains).toHaveLength(2);
    expect(drains[1]!.playState).toBe("running");
    drains[1]!.finish();
    expect(onDismiss).toHaveBeenCalledWith("t1");
  });

  it("stays held at full when replaced while the pointer is over it", () => {
    const item = (label: string) => ({ id: "move:1", label });
    const { rerender } = render(
      <Toast duration={5000} items={[item("first")]} onDismiss={vi.fn()} />
    );
    fireEvent.mouseEnter(screen.getByRole("status"));

    rerender(<Toast duration={5000} items={[item("second")]} onDismiss={vi.fn()} />);

    expect(drains[0]).toMatchObject({ currentTime: 0, playState: "paused" });
  });
});
