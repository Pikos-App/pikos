import { DEFAULT_EVENT_COLOR, PALETTE_COLORS } from "@pikos/core";
import { tokenHex } from "@pikos/ui";
import { describe, expect, it } from "vitest";

import { chipFolderStyle, eventColors, type EventScheme } from "./calendarColors";

function channel(hex: string, at: number): number {
  return parseInt(hex.slice(at, at + 2), 16) / 255;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const c = channel(hex, at);

    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);

  return (hi! + 0.05) / (lo! + 0.05);
}

function atOpacity(fg: string, bg: string, alpha: number): string {
  const mixed = [1, 3, 5].map((at) =>
    Math.round((channel(fg, at) * alpha + channel(bg, at) * (1 - alpha)) * 255)
  );

  return `#${mixed.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

const COLORS = [...PALETTE_COLORS.map((c) => c.value), DEFAULT_EVENT_COLOR];
const SCHEMES: EventScheme[] = ["light", "dark"];

describe("eventColors", () => {
  for (const scheme of SCHEMES) {
    it.each(COLORS)(`keeps the title's ink at 4.5:1 on its fill in ${scheme}: %s`, (color) => {
      const { fill, ink } = eventColors(color, scheme);

      expect(contrast(ink, fill)).toBeGreaterThanOrEqual(4.5);
    });

    it.each(COLORS)(`keeps the time, at 72% of the ink, at 4.5:1 in ${scheme}: %s`, (color) => {
      const { fill, ink } = eventColors(color, scheme);

      expect(contrast(atOpacity(ink, fill, 0.72), fill)).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("tints the light fill with about 24% of the colour, so a block holds its own on the ground", () => {
    expect(eventColors("#539BF5", "light").fill).toBe("#d3e4f8");
  });
});

describe("chipFolderStyle", () => {
  it("carries the folder colour and both themes' fill and ink", () => {
    const style = chipFolderStyle("#D9577A") as Record<string, string>;

    expect(style["--event-color"]).toBe("#D9577A");
    expect(style["--event-fill-light"]).toBe(eventColors("#D9577A", "light").fill);
    expect(style["--event-ink-dark"]).toBe(eventColors("#D9577A", "dark").ink);
  });

  it("falls back to the default event colour when none is provided", () => {
    const style = chipFolderStyle() as Record<string, string>;

    expect(style["--event-color"]).toBe(DEFAULT_EVENT_COLOR);
  });

  it("draws a page in no folder in the grey the phone uses, which no folder can take", () => {
    expect(DEFAULT_EVENT_COLOR.toLowerCase()).toBe(tokenHex("color-folder-none", "light"));
    expect(PALETTE_COLORS.map((c) => c.value)).not.toContain(DEFAULT_EVENT_COLOR);
  });
});
