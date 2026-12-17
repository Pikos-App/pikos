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
});
