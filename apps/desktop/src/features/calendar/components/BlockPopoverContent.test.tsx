import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Popover, PopoverAnchor } from "@/components/ui/popover";

import { BlockPopoverContent } from "./BlockPopoverContent";

vi.mock("@/shared/context/UIContext", () => ({ useUI: () => ({ rightPanel: "calendar" }) }));

function renderOpen(children: React.ReactNode) {
  render(
    <Popover open>
      <PopoverAnchor />
      <BlockPopoverContent aria-label="Block">{children}</BlockPopoverContent>
    </Popover>
  );
}

describe("a calendar block's popover", () => {
  it("opens focused on itself when it has no title to type, not on its first chip", async () => {
    renderOpen(
      <>
        <button>Open</button>
        <button>Open page</button>
      </>
    );

    const popover = await screen.findByRole("dialog", { name: "Block" });
    expect(popover).toHaveFocus();
    expect(screen.getByRole("button", { name: "Open" })).not.toHaveFocus();
  });

  it("opens focused on its title when it has one", async () => {
    renderOpen(
      <>
        <input aria-label="Title" />
        <button>Open page</button>
      </>
    );

    expect(await screen.findByRole("textbox", { name: "Title" })).toHaveFocus();
  });
});
