import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { COMMAND_MENU_ITEMS, useGlobalShortcuts, useMenuEvents } from "@/App";
import { Keyboard } from "@/shared/keyboard/registry";
import { isScreenMenuId, registerScreenMenu, type ScreenMenuId } from "@/shared/menu/screenMenu";

const stubs = vi.hoisted(() => {
  const calls: unknown[][] = [];
  const spy =
    (name: string) =>
    (...args: unknown[]) =>
      void calls.push([name, ...args]);
  return {
    calendar: {
      setDensity: spy("calendar.setDensity"),
      setTextSize: spy("calendar.setTextSize"),
      setViewMode: spy("calendar.setViewMode"),
      stepDensity: spy("calendar.stepDensity"),
      stepTextSize: spy("calendar.stepTextSize"),
    },
    calls,
    editor: { setFontSize: spy("editor.setFontSize"), stepFontSize: spy("editor.stepFontSize") },
    interfaceSettings: {
      setTextScale: spy("interface.setTextScale"),
      stepTextScale: spy("interface.stepTextScale"),
    },
    ui: {
      activePageId: "p1" as string | null,
      rightPanel: "editor",
      setActivePage: spy("ui.setActivePage"),
      setActiveViewId: spy("ui.setActiveViewId"),
      setOpenDialog: spy("ui.setOpenDialog"),
      setRightPanel: spy("ui.setRightPanel"),
      setSettingsOpen: spy("ui.setSettingsOpen"),
      setSettingsSection: spy("ui.setSettingsSection"),
      setSidebarCollapsed: spy("ui.setSidebarCollapsed"),
      settingsOpen: false,
      stepHistory: spy("ui.stepHistory"),
    },
    updater: { checkForUpdates: spy("updater.checkForUpdates") },
  };
});

vi.mock("@/shared/context/UIContext", async (original) => ({
  ...(await original<object>()),
  useUI: () => stubs.ui,
}));
vi.mock("@/shared/context/UpdateContext", async (original) => ({
  ...(await original<object>()),
  useUpdate: () => stubs.updater,
}));
vi.mock("@/shared/context/PagesContext", async (original) => ({
  ...(await original<object>()),
  usePages: () => ({ folders: [] }),
}));
vi.mock("@/shared/context/CalendarSettingsContext", async (original) => ({
  ...(await original<object>()),
  useCalendarSettings: () => stubs.calendar,
}));
vi.mock("@/shared/context/EditorSettingsContext", async (original) => ({
  ...(await original<object>()),
  useEditorSettings: () => stubs.editor,
}));
vi.mock("@/shared/context/InterfaceSettingsContext", async (original) => ({
  ...(await original<object>()),
  useInterfaceSettings: () => stubs.interfaceSettings,
}));

const MENU_RS = readFileSync(resolve(__dirname, "../src-tauri/src/menu.rs"), "utf8");

/** Each native menu item with a key, read from the Rust menu so a key changed there is checked. */
function menuAccelerators(): Map<string, { accelerator: string; title: string }> {
  const items = new Map<string, { accelerator: string; title: string }>();
  const item =
    /MenuItemBuilder::new\("([^"]+)"\)\s*\.id\("([a-z_]+)"\)\s*\.accelerator\("([^"]+)"\)/g;
  for (const [, title = "", id = "", accelerator = ""] of MENU_RS.matchAll(item)) {
    items.set(id, { accelerator, title });
  }

  return items;
}

/** The menu ids Rust hands to the webview's `__onMenuEvent`. */
function forwardedIds(): string[] {
  const forwarded = /match id\.as_str\(\) \{([\s\S]*?)=>/.exec(MENU_RS)?.[1] ?? "";

  return [...forwarded.matchAll(/"([a-z_]+)"/g)].map(([, id = ""]) => id);
}

/** Presses a Tauri accelerator, with both Cmd and Ctrl held so `Mod` matches on any platform. */
function press(accelerator: string) {
  const parts = accelerator.split("+");
  const key = parts.pop() ?? "";
  Keyboard.handle(
    new KeyboardEvent("keydown", {
      altKey: parts.includes("Alt"),
      ctrlKey: parts.includes("CmdOrCtrl"),
      key,
      metaKey: parts.includes("CmdOrCtrl"),
      shiftKey: parts.includes("Shift"),
    })
  );
}

function takeCalls(): unknown[][] {
  return stubs.calls.splice(0);
}

/** Menu items whose key the app shell registers; the rest are bound by the screen that owns them. */
const SHELL_MENU_ITEMS = [
  "settings",
  "close_page",
  "keyboard_shortcuts",
  "go_back",
  "go_forward",
  "calendar_density_up",
  "calendar_density_down",
  "calendar_density_reset",
  "text_bigger",
  "text_smaller",
  "text_actual_size",
];

/** Every label a key binding in the app's source gives its command. */
function bindingLabels(): Set<string> {
  const labels = new Set<string>();
  const sources = readdirSync(__dirname, { recursive: true, withFileTypes: true }).filter(
    (entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.includes(".test.")
  );
  for (const entry of sources) {
    const source = readFileSync(join(entry.parentPath, entry.name), "utf8");
    for (const [, label = ""] of source.matchAll(/label: "([^"]+)"/g)) labels.add(label);
  }

  return labels;
}

describe("the native menu", () => {
  beforeEach(() => {
    takeCalls();
  });

  afterEach(() => {
    takeCalls();
  });

  // qa: WIN-09
  it("gives each of the shell's menu items the effect its key has", () => {
    const { unmount } = renderHook(() => {
      useMenuEvents();
      useGlobalShortcuts();
    });
    const items = menuAccelerators();

    for (const id of SHELL_MENU_ITEMS) {
      const item = items.get(id);
      expect(item, `${id} has a key in menu.rs`).toBeDefined();

      window.__onMenuEvent?.(id as Parameters<NonNullable<typeof window.__onMenuEvent>>[0]);
      const fromMenu = takeCalls();
      press(item?.accelerator ?? "");
      const fromKey = takeCalls();

      expect(fromMenu.length, `${id} does something`).toBeGreaterThan(0);
      expect(fromKey, `${item?.title} and ${item?.accelerator} agree`).toEqual(fromMenu);
    }

    unmount();
  });

  it("offers Close page in the palette only with a page open", () => {
    const offered = () => Keyboard.listCommands().some((b) => b.label === "Close page");
    const { rerender, unmount } = renderHook(() => useGlobalShortcuts());
    expect(offered()).toBe(true);

    stubs.ui.activePageId = null;
    rerender();
    expect(offered()).toBe(false);

    stubs.ui.activePageId = "p1";
    unmount();
  });

  it("names a command some screen binds for each item that stands for one", () => {
    const labels = bindingLabels();

    for (const [id, label] of Object.entries(COMMAND_MENU_ITEMS)) {
      expect(labels, `${id} runs "${label}"`).toContain(label);
    }
  });

  // qa: WIN-13:4
  it("hands each Page item and New Folder to the screen that registered it", () => {
    const { unmount } = renderHook(() => useMenuEvents());
    const pageItems = /const PAGE_ITEMS[^=]*= \[([\s\S]*?)\];/.exec(MENU_RS)?.[1] ?? "";
    const ids = [...pageItems.matchAll(/\("([a-z_]+)"/g)].map(([, id = ""]) => id);
    expect(ids).toHaveLength(6);

    for (const id of [...ids, "new_folder"]) {
      expect(isScreenMenuId(id), `${id} is a screen's item`).toBe(true);
      const handler = vi.fn();
      const unregister = registerScreenMenu(id as ScreenMenuId, handler);
      window.__onMenuEvent?.(id as ScreenMenuId);
      unregister();
      window.__onMenuEvent?.(id as ScreenMenuId);

      expect(handler, `${id} reaches its screen while registered`).toHaveBeenCalledTimes(1);
    }

    unmount();
  });

  // qa: WIN-13:4
  it("opens Import… on Settings' Your data", () => {
    const { unmount } = renderHook(() => useMenuEvents());

    window.__onMenuEvent?.("import");

    expect(takeCalls()).toEqual([
      ["ui.setSettingsSection", "data"],
      ["ui.setSettingsOpen", true],
    ]);
    unmount();
  });

  // qa: CAL-32:2
  it("shows the calendar on the span each of View's Day, Week and Month View names", () => {
    const { unmount } = renderHook(() => useMenuEvents());
    const spans = {
      "Day View": "day",
      "Month View": "month",
      "Week View": "time",
    };

    for (const [title, mode] of Object.entries(spans)) {
      const id = new RegExp(`MenuItemBuilder::new\\("${title}"\\)\\s*\\.id\\("([a-z_]+)"\\)`).exec(
        MENU_RS
      )?.[1];
      expect(id, `${title} is in menu.rs`).toBeDefined();
      expect(forwardedIds(), `${title} reaches the webview`).toContain(id);

      window.__onMenuEvent?.(id as Parameters<NonNullable<typeof window.__onMenuEvent>>[0]);

      expect(takeCalls(), title).toEqual([
        ["calendar.setViewMode", mode],
        ["ui.setRightPanel", "calendar"],
      ]);
    }

    unmount();
  });

  it("forwards every item with a key to the webview", () => {
    expect(forwardedIds()).toEqual(expect.arrayContaining([...menuAccelerators().keys()]));
    expect(forwardedIds()).toEqual(expect.arrayContaining(Object.keys(COMMAND_MENU_ITEMS)));
  });
});
