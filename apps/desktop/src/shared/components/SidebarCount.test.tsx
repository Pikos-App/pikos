import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SidebarCount } from "./SidebarCount";

function stubReducedMotion(reduce: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: reduce }))
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SidebarCount", () => {
  it("shows its first count still", () => {
    render(<SidebarCount value={4} />);

    expect(screen.getByText("4").className).not.toMatch(/animate-count/);
  });

  it("rolls down to one fewer, the old number sliding out as the new one slides in", () => {
    stubReducedMotion(false);
    const { rerender } = render(<SidebarCount value={5} />);

    rerender(<SidebarCount value={4} />);

    expect(screen.getByText("5")).toHaveClass("animate-count-out-down");
    expect(screen.getByText("5")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("4")).toHaveClass("animate-count-in-down");
  });

  it("rolls up to one more", () => {
    stubReducedMotion(false);
    const { rerender } = render(<SidebarCount value={4} />);

    rerender(<SidebarCount value={5} />);

    expect(screen.getByText("4")).toHaveClass("animate-count-out-up");
    expect(screen.getByText("5")).toHaveClass("animate-count-in-up");
  });

  it("restarts from the new pair when it changes again mid-roll", () => {
    stubReducedMotion(false);
    const { rerender } = render(<SidebarCount value={6} />);

    rerender(<SidebarCount value={5} />);
    rerender(<SidebarCount value={4} />);

    expect(screen.queryByText("6")).toBeNull();
    expect(screen.getByText("5")).toHaveClass("animate-count-out-down");
    expect(screen.getByText("4")).toHaveClass("animate-count-in-down");
  });

  it("drops the old number once it has rolled out", () => {
    stubReducedMotion(false);
    const { rerender } = render(<SidebarCount value={5} />);
    rerender(<SidebarCount value={4} />);

    // jsdom has no AnimationEvent, so React listens for the prefixed name.
    fireEvent(screen.getByText("5"), new Event("webkitAnimationEnd", { bubbles: true }));

    expect(screen.queryByText("5")).toBeNull();
  });

  it("swaps the number without a roll under Reduce Motion", () => {
    stubReducedMotion(true);
    const { rerender } = render(<SidebarCount value={5} />);

    rerender(<SidebarCount value={4} />);

    expect(screen.queryByText("5")).toBeNull();
    expect(screen.getByText("4").className).not.toMatch(/animate-count/);
  });

  it("stays still when a count past 99 changes but still reads 99+", () => {
    stubReducedMotion(false);
    const { rerender } = render(<SidebarCount value={120} />);

    rerender(<SidebarCount value={121} />);

    expect(screen.getByText("99+").className).not.toMatch(/animate-count/);
  });
});
