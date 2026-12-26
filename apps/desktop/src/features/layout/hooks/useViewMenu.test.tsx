import { NoopPlatformAdapter } from "@pikos/core";
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useUI } from "@/shared/context/UIContext";
import { runScreenMenu } from "@/shared/menu/screenMenu";
import { setPlatform } from "@/shared/platform";
import { renderHookWithProviders } from "@/test/renderWithProviders";

import { useLeftNavToggle } from "./useLeftNavToggle";
import { useViewMenu } from "./useViewMenu";

let platform: NoopPlatformAdapter;

function lastTitles() {
  const calls = platform.calls.filter(({ method }) => method === "setViewMenuTitles");

  return calls[calls.length - 1]?.args[0];
}

function renderViewMenu(goToToday = () => {}) {
  return renderHookWithProviders(() => {
    useViewMenu(goToToday);
    return { nav: useLeftNavToggle(), ui: useUI() };
  });
}

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1480, writable: true });
  platform = new NoopPlatformAdapter();
  setPlatform(platform);
});

afterEach(() => {
  setPlatform(null);
  localStorage.clear();
});

describe("the View menu's pane items", () => {
  // qa: WIN-16:2
  it("are named for what a click will do as the sidebar and calendar change", () => {
    const { result } = renderViewMenu();
    act(() => result.current.ui.setRightPanel("editor"));
    expect(lastTitles()).toEqual({ calendarShown: false, sidebarShown: true });

    act(() => result.current.ui.setSidebarCollapsed(true));
    expect(lastTitles()).toEqual({ calendarShown: false, sidebarShown: false });

    act(() => result.current.ui.setRightPanel("calendar"));
    expect(lastTitles()).toEqual({ calendarShown: true, sidebarShown: false });
  });

  it("shows the calendar on today for Go to Today, from a page as from the calendar", () => {
    const goToToday = vi.fn();
    const { result } = renderViewMenu(goToToday);
    act(() => result.current.ui.setRightPanel("editor"));

    act(() => runScreenMenu("go_to_today"));

    expect(result.current.ui.rightPanel).toBe("calendar");
    expect(goToToday).toHaveBeenCalledTimes(1);
  });

  // qa: WIN-16:2
  it("shows a sidebar focus mode hid, as its key does, so the item does what its name says", () => {
    const { result } = renderViewMenu();
    act(() => result.current.ui.setFocusZen(true));
    expect(lastTitles()).toMatchObject({ sidebarShown: false });

    act(() => runScreenMenu("toggle_sidebar"));

    expect(result.current.nav.isOpen).toBe(true);
    expect(lastTitles()).toMatchObject({ sidebarShown: true });
  });
});
