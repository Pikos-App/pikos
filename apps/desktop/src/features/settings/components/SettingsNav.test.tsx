import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { InterfaceSettingsProvider } from "@/shared/context/InterfaceSettingsContext";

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
    <InterfaceSettingsProvider>
      <SettingsNav active="data" isLocked={isLocked} onNavigate={onNavigate} />
    </InterfaceSettingsProvider>
  );
  return onNavigate;
}

function titleRow() {
  return screen.getByRole("navigation", { name: "Settings sections" }).previousElementSibling;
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
  });

  it("on the Mac, its top row sits under the window buttons and drags the window", () => {
    overlay.on = true;
    renderNav(false);

    expect(titleRow()).toHaveAttribute("data-tauri-drag-region");
  });

  it("elsewhere, its top row doesn't drag the window", () => {
    renderNav(false);

    expect(titleRow()).not.toHaveAttribute("data-tauri-drag-region");
  });

  // qa: CLOUD-124:2
  it("offers no iCloud section in a build without iCloud sync, which the release build is", () => {
    renderNav(false);

    expect(screen.getByRole("button", { name: "Calendar accounts" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "iCloud" })).not.toBeInTheDocument();
  });
});
