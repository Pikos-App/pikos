import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";

import { SettingsNav } from "./SettingsNav";

const overlay = vi.hoisted(() => ({ on: false }));
vi.mock("@/shared/hooks/useWindowButtonsOverlay", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useWindowButtonsOverlay: () => overlay.on,
}));

afterEach(() => {
  cleanup();
  overlay.on = false;
});

function renderNav(isLocked: boolean) {
  const onNavigate = vi.fn();
  render(
    <TooltipProvider>
      <SettingsNav active="data" isLocked={isLocked} onClose={vi.fn()} onNavigate={onNavigate} />
    </TooltipProvider>
  );
  return onNavigate;
}

describe("SettingsNav", () => {
  it("moves to another section", () => {
    const onNavigate = renderNav(false);

    fireEvent.click(screen.getByRole("button", { name: "General" }));

    expect(onNavigate).toHaveBeenCalledWith("general");
  });

  it("keeps to the open section while locked", () => {
    renderNav(true);

    expect(screen.getByRole("button", { name: "General" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Your data" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Close settings" })).toBeEnabled();
  });

  it("on the Mac, its header is the title bar: it drags the window and clears the window buttons", () => {
    overlay.on = true;
    renderNav(false);

    const header = screen.getByText("Settings").parentElement!;
    expect(header).toHaveAttribute("data-tauri-drag-region");
    expect(header.className).toContain("pl-[80px]");
  });

  it("elsewhere, its header neither drags the window nor leaves room for window buttons", () => {
    renderNav(false);

    const header = screen.getByText("Settings").parentElement!;
    expect(header).not.toHaveAttribute("data-tauri-drag-region");
    expect(header.className).not.toContain("pl-[80px]");
  });

  // qa: CLOUD-124:2
  it("offers no iCloud section in a build without iCloud sync, which the release build is", () => {
    renderNav(false);

    expect(screen.getByRole("button", { name: "Calendar accounts" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "iCloud" })).not.toBeInTheDocument();
  });
});
