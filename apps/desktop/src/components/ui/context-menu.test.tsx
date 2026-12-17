import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "./context-menu";

const warn = vi.hoisted(() => vi.fn());

vi.mock("@/shared/logger", () => ({
  createLogger: () => ({ debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn }),
}));

function openMenu() {
  render(
    <ContextMenu>
      <ContextMenuTrigger>Row</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem>Rename</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
  fireEvent.contextMenu(screen.getByText("Row"));
}

afterEach(() => {
  vi.restoreAllMocks();
  warn.mockClear();
});

describe("ContextMenuContent", () => {
  it("logs how a menu closed when it closes right after opening", async () => {
    // A held clock, so a slow run (coverage) can't stretch the open past the quick-close window.
    vi.spyOn(performance, "now").mockReturnValue(1000);
    openMenu();
    await screen.findByRole("menu");

    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toMatch(/ms after opening: Escape, to menu/);
  });

  it("logs nothing when a menu stayed open long enough to be seen", async () => {
    openMenu();
    await screen.findByRole("menu");

    const later = performance.now() + 1000;
    vi.spyOn(performance, "now").mockReturnValue(later);
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });

    expect(warn).not.toHaveBeenCalled();
  });
});

describe("ContextMenuItem", () => {
  function openWith(onSelect: (event: Event) => void) {
    render(
      <ContextMenu>
        <ContextMenuTrigger>Row</ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem onSelect={onSelect}>Rename</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );
    fireEvent.contextMenu(screen.getByText("Row"));
  }

  it("marks the item a pick closes the menu on, after running the pick", async () => {
    const onSelect = vi.fn();
    openWith(onSelect);
    const item = await screen.findByRole("menuitem", { name: "Rename" });

    fireEvent.click(item);

    expect(onSelect).toHaveBeenCalledOnce();
    expect(item).toHaveAttribute("data-picked");
  });

  it("leaves unmarked a pick that keeps the menu open", async () => {
    openWith((event) => event.preventDefault());
    const item = await screen.findByRole("menuitem", { name: "Rename" });

    fireEvent.click(item);

    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(item).not.toHaveAttribute("data-picked");
  });
});
