import { afterEach, describe, expect, it, vi } from "vitest";

// The platform is pinned where the app reads it, not by mocking the module: vitest settles a
// queued unmock and the next test's mock in parallel, so either could win.
async function loadFor(platform: "mac" | "other") {
  vi.resetModules();
  vi.stubGlobal("navigator", {
    ...navigator,
    platform: platform === "mac" ? "MacIntel" : "Linux x86_64",
  });
  return import("./formatCombo");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("formatCombo on the Mac", () => {
  it("splits a combo into one token per key", async () => {
    const { formatCombo } = await loadFor("mac");
    expect(formatCombo("Mod+K")).toEqual(["⌘", "K"]);
  });

  it("writes modifiers in Apple's order, ⌃⌥⇧⌘, whatever order the combo names them in", async () => {
    const { formatCombo } = await loadFor("mac");
    expect(formatCombo("Mod+Shift+E")).toEqual(["⇧", "⌘", "E"]);
    expect(formatCombo("Mod+Alt+ArrowUp")).toEqual(["⌥", "⌘", "↑"]);
    expect(formatCombo("Shift+Mod+Ctrl+Alt+K")).toEqual(["⌃", "⌥", "⇧", "⌘", "K"]);
  });

  it("keeps keys that aren't modifiers in the order they were written", async () => {
    const { formatCombo } = await loadFor("mac");
    expect(formatCombo("Mod+1…9")).toEqual(["⌘", "1…9"]);
  });

  it("reads a combo in any case, as tooltips write them lower-case", async () => {
    const { formatCombo } = await loadFor("mac");
    expect(formatCombo("mod+shift+c")).toEqual(["⇧", "⌘", "C"]);
    expect(formatCombo("Option+N")).toEqual(["⌥", "N"]);
  });

  it("maps named keys to their glyphs", async () => {
    const { formatCombo } = await loadFor("mac");
    expect(formatCombo("Enter")).toEqual(["↵"]);
    expect(formatCombo("Tab")).toEqual(["⇥"]);
    expect(formatCombo("Escape")).toEqual(["Esc"]);
    expect(formatCombo("Space")).toEqual(["Space"]);
    expect(formatCombo("Mod+Backspace")).toEqual(["⌘", "⌫"]);
    expect(formatCombo("Delete")).toEqual(["⌦"]);
    expect(formatCombo("ArrowUp")).toEqual(["↑"]);
    expect(formatCombo("ArrowDown")).toEqual(["↓"]);
    expect(formatCombo("ArrowLeft")).toEqual(["←"]);
    expect(formatCombo("ArrowRight")).toEqual(["→"]);
  });

  it("upper-cases a bare letter and leaves punctuation alone", async () => {
    const { formatCombo } = await loadFor("mac");
    expect(formatCombo("t")).toEqual(["T"]);
    expect(formatCombo("Mod+,")).toEqual(["⌘", ","]);
    expect(formatCombo("Mod+\\")).toEqual(["⌘", "\\"]);
  });

  it("joins a combo into one cap's text with nothing between the keys", async () => {
    const { comboLabel } = await loadFor("mac");
    expect(comboLabel("Mod+Shift+C")).toBe("⇧⌘C");
    expect(comboLabel("Shift+Enter")).toBe("⇧↵");
  });
});

describe("formatCombo elsewhere", () => {
  it("spells the modifiers out, Ctrl first, as Ctrl+Alt+Shift", async () => {
    const { formatCombo } = await loadFor("other");
    expect(formatCombo("Mod+Shift+E")).toEqual(["Ctrl", "Shift", "E"]);
    expect(formatCombo("Shift+Alt+Mod+K")).toEqual(["Ctrl", "Alt", "Shift", "K"]);
    expect(formatCombo("Mod+Backspace")).toEqual(["Ctrl", "Backspace"]);
    expect(formatCombo("Delete")).toEqual(["Del"]);
  });

  it("joins a combo into one cap's text with a plus between the keys", async () => {
    const { comboLabel } = await loadFor("other");
    expect(comboLabel("Mod+Shift+C")).toBe("Ctrl+Shift+C");
  });
});
