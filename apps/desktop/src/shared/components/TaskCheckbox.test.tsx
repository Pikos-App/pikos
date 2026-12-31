import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { TaskCheckbox } from "./TaskCheckbox";

const noop = () => {};
const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

/** jsdom has no AnimationEvent, so React listens for the prefixed event and the name is set by hand. */
function endAnimation(box: HTMLElement, animationName: string) {
  const event = new Event("webkitAnimationEnd", { bubbles: true });
  Object.defineProperty(event, "animationName", { value: animationName });
  fireEvent(box, event);
}

describe("TaskCheckbox's tick", () => {
  it("plays when an open box is finished and settles once its hold ends", () => {
    const { rerender } = render(<TaskCheckbox onChange={noop} status="not_started" />);
    const box = screen.getByRole("checkbox");
    expect(box).not.toHaveAttribute("data-ticking");

    rerender(<TaskCheckbox onChange={noop} status="done" />);
    expect(box).toHaveAttribute("data-ticking");

    endAnimation(box, "tick-press");
    expect(box).toHaveAttribute("data-ticking");
    endAnimation(box, "tick-hold");
    expect(box).not.toHaveAttribute("data-ticking");
    expect(box).toHaveAttribute("data-checked");
  });

  it("stops when the box is unticked during its hold", () => {
    const { rerender } = render(<TaskCheckbox onChange={noop} status="not_started" />);
    rerender(<TaskCheckbox onChange={noop} status="done" />);
    rerender(<TaskCheckbox onChange={noop} status="not_started" />);

    expect(screen.getByRole("checkbox")).not.toHaveAttribute("data-ticking");
  });

  it("never plays for a skip", () => {
    const { rerender } = render(<TaskCheckbox onChange={noop} status="not_started" />);
    rerender(<TaskCheckbox onChange={noop} status="skipped" />);

    expect(screen.getByRole("checkbox")).not.toHaveAttribute("data-ticking");
  });

  it.each([
    ["finished an hour ago", secondsAgo(3600), false],
    ["with no time given", undefined, false],
    ["finished just now, as a repeating page's date on the calendar is", secondsAgo(0), true],
  ])("a box that appears done, %s", (_, completedAt, plays) => {
    render(<TaskCheckbox completedAt={completedAt} onChange={noop} status="done" />);

    expect(screen.getByRole("checkbox").hasAttribute("data-ticking")).toBe(plays);
  });
});
