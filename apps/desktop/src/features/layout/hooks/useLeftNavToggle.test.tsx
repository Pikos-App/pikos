import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { useUI } from "@/shared/context/UIContext";
import { renderHookWithProviders } from "@/test/renderWithProviders";

import { useLeftNavToggle } from "./useLeftNavToggle";

function setWidth(w: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: w, writable: true });
  window.dispatchEvent(new Event("resize"));
}

beforeEach(() => {
  localStorage.clear();
  setWidth(1480); // xl by default
});
afterEach(() => {
  localStorage.clear();
});

describe("useLeftNavToggle — large layout (xl/lg/md)", () => {
  it("isOpen mirrors !sidebarCollapsed at xl", () => {
    setWidth(1480);
    const { result } = renderHookWithProviders(() => {
      const ui = useUI();
      const nav = useLeftNavToggle();
      return { nav, ui };
    });

    expect(result.current.nav.isOpen).toBe(true);
    act(() => result.current.ui.setSidebarCollapsed(true));
    expect(result.current.nav.isOpen).toBe(false);
  });

  it("isOpen mirrors !sidebarCollapsed at lg", () => {
    setWidth(1100);
    const { result } = renderHookWithProviders(() => {
      const ui = useUI();
      const nav = useLeftNavToggle();
      return { nav, ui };
    });

    expect(result.current.nav.isOpen).toBe(true);
    act(() => result.current.ui.setSidebarCollapsed(true));
    expect(result.current.nav.isOpen).toBe(false);
  });

  it("isOpen mirrors !sidebarCollapsed at md", () => {
    setWidth(900);
    const { result } = renderHookWithProviders(() => {
      const ui = useUI();
      const nav = useLeftNavToggle();
      return { nav, ui };
    });

    expect(result.current.nav.isOpen).toBe(true);
    act(() => result.current.ui.setSidebarCollapsed(true));
    expect(result.current.nav.isOpen).toBe(false);
  });

  it("toggle flips sidebarCollapsed (and not the drawer) at large widths", () => {
    setWidth(1480);
    const { result } = renderHookWithProviders(() => {
      const ui = useUI();
      const nav = useLeftNavToggle();
      return { nav, ui };
    });

    expect(result.current.ui.sidebarCollapsed).toBe(false);
    act(() => result.current.nav.toggle());
    expect(result.current.ui.sidebarCollapsed).toBe(true);
    expect(result.current.ui.pageListDrawerOpen).toBe(false);

    act(() => result.current.nav.toggle());
    expect(result.current.ui.sidebarCollapsed).toBe(false);
  });
});

describe("useLeftNavToggle — the pane whose header holds the button", () => {
  function renderToggle() {
    return renderHookWithProviders(() => ({ nav: useLeftNavToggle(), ui: useUI() }));
  }

  it("is the sidebar while it shows", () => {
    setWidth(1480);
    const { result } = renderToggle();

    expect(result.current.nav.host).toBe("sidebar");
  });

  it("is the page list when the window is too narrow for the sidebar", () => {
    setWidth(900);
    const { result } = renderToggle();

    expect(result.current.nav.host).toBe("pageList");
  });

  it("is the right panel once the sidebar and list are hidden, or in focus mode", () => {
    setWidth(1480);
    const { result } = renderToggle();

    act(() => result.current.ui.setSidebarCollapsed(true));
    expect(result.current.nav.host).toBe("rightPanel");

    act(() => result.current.ui.setSidebarCollapsed(false));
    act(() => result.current.ui.setFocusZen(true));
    expect(result.current.nav.host).toBe("rightPanel");
  });

  it("is the right panel when the list is a drawer, and the drawer once it covers that panel", () => {
    setWidth(600);
    const { result } = renderToggle();
    expect(result.current.nav.host).toBe("rightPanel");

    act(() => result.current.ui.setPageListDrawerOpen(true));
    expect(result.current.nav.host).toBe("pageList");
  });
});

describe("useLeftNavToggle — small layout (sm)", () => {
  it("isOpen mirrors pageListDrawerOpen at sm", () => {
    setWidth(600);
    const { result } = renderHookWithProviders(() => {
      const ui = useUI();
      const nav = useLeftNavToggle();
      return { nav, ui };
    });

    expect(result.current.nav.isOpen).toBe(false);
    act(() => result.current.ui.setPageListDrawerOpen(true));
    expect(result.current.nav.isOpen).toBe(true);
  });

  it("toggle flips pageListDrawerOpen (and not sidebarCollapsed) at sm", () => {
    setWidth(600);
    const { result } = renderHookWithProviders(() => {
      const ui = useUI();
      const nav = useLeftNavToggle();
      return { nav, ui };
    });

    expect(result.current.ui.pageListDrawerOpen).toBe(false);
    expect(result.current.ui.sidebarCollapsed).toBe(false);
    act(() => result.current.nav.toggle());
    expect(result.current.ui.pageListDrawerOpen).toBe(true);
    expect(result.current.ui.sidebarCollapsed).toBe(false);

    act(() => result.current.nav.toggle());
    expect(result.current.ui.pageListDrawerOpen).toBe(false);
  });

  it("does not consult sidebarCollapsed for openness at sm", () => {
    setWidth(600);
    const { result } = renderHookWithProviders(() => {
      const ui = useUI();
      const nav = useLeftNavToggle();
      return { nav, ui };
    });

    act(() => result.current.ui.setSidebarCollapsed(true));
    expect(result.current.nav.isOpen).toBe(false);
    act(() => result.current.ui.setPageListDrawerOpen(true));
    expect(result.current.nav.isOpen).toBe(true);
  });
});
