import { describe, expect, it } from "vitest";

import { renderTokenCss, renderValue } from "./css.ts";
import { resolveColor } from "./swift.ts";
import type { ColorScheme, ColorValue, Contrast, TokenValue } from "./token-types.ts";
import { isColorValue } from "./token-types.ts";
import {
  PRIMITIVES,
  SEMANTIC_GROUPS,
  SEMANTIC_TOKENS,
  TAILWIND_ALIAS_GROUPS,
  tokenHex,
  tokenValue,
} from "./tokens.ts";

function walk(value: TokenValue): TokenValue[] {
  if (value.kind === "mix") return [value, ...walk(value.from), ...walk(value.to)];
  if (value.kind === "shadow") return [value, ...value.layers.flatMap((l) => walk(l.color))];
  return [value];
}

const semanticValues = [...SEMANTIC_TOKENS.values()].flatMap((t) => [
  t.value,
  ...(t.dark ? [t.dark] : []),
  ...(t.contrast ? [t.contrast.light, t.contrast.dark] : []),
]);

describe("CSS rendering", () => {
  it("renders each value kind the way app.css spells it", () => {
    expect(renderValue(tokenValue("color-brand-500", "light"))).toBe("#a65544");
    expect(renderValue(tokenValue("surface-selected", "dark"))).toBe(
      "color-mix(in srgb, #2dd4a8 12%, transparent)"
    );
    expect(renderValue(tokenValue("shadow-app-popover", "light"))).toBe(
      "0 0 0 0.5px var(--border-hairline-strong), 0 2px 6px rgba(0, 0, 0, 0.06), 0 18px 48px rgba(0, 0, 0, 0.18)"
    );
    expect(renderValue(tokenValue("text-page-title", "light"))).toBe(
      "600 28px/1.2 var(--font-display)"
    );
    expect(renderValue(tokenValue("font-mono", "light"))).toBe(
      '"SF Mono", ui-monospace, monospace'
    );
    expect(renderValue(tokenValue("tracking-tight", "light"))).toBe("-0.02em");
    expect(renderValue(tokenValue("motion-base", "light"))).toBe("240ms");
    expect(renderValue(tokenValue("ease-out", "light"))).toBe("cubic-bezier(0.25, 1, 0.5, 1)");
    expect(renderValue(tokenValue("border-hairline", "dark"))).toBe("rgba(255, 255, 255, 0.08)");
  });

  it("emits the three tiers in the order app.css declares them", () => {
    const css = renderTokenCss();
    const order = ["@theme {", ":root {", ".dark {", "@theme inline {"].map((s) => css.indexOf(s));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    expect(css).toContain("  --color-brand-500: #a65544;");
    expect(css).toContain("  --surface-primary: #ffffff;");
    expect(css).toContain("  --color-surface-primary: var(--surface-primary);");
  });

  it("points a bare transition utility's length and curve at the motion scale", () => {
    const bridge = renderTokenCss().slice(renderTokenCss().indexOf("@theme inline {"));

    expect(bridge).toContain("  --default-transition-duration: var(--motion-quick);");
    expect(bridge).toContain("  --default-transition-timing-function: var(--ease-out);");
  });

  it("breaks a shadow too long for one line the way prettier does", () => {
    expect(renderTokenCss()).toContain(
      [
        "  --shadow-app-popover:",
        "    0 0 0 0.5px var(--border-hairline-strong), 0 2px 6px rgba(0, 0, 0, 0.06),",
        "    0 18px 48px rgba(0, 0, 0, 0.18);",
      ].join("\n")
    );
  });
});

describe("light / dark completeness", () => {
  it("gives every literal color and shadow an explicit dark value", () => {
    const missing = [...SEMANTIC_TOKENS.values()]
      .filter((t) => t.dark === undefined)
      .filter((t) => t.value.kind === "shadow" || (isColorValue(t.value) && t.value.kind !== "ref"))
      .map((t) => t.name);
    // Only aliases and unthemed metrics may inherit :root in dark mode.
    expect(missing).toEqual([]);
  });

  it("resolves every semantic token in both schemes", () => {
    for (const name of SEMANTIC_TOKENS.keys()) {
      expect(tokenValue(name, "light")).toBeDefined();
      expect(tokenValue(name, "dark")).toBeDefined();
    }
  });

  it("resolves the surface color the theme-color meta tag uses", () => {
    expect(tokenHex("surface-content", "light")).toBe("#fbfbf9");
    expect(tokenHex("surface-content", "dark")).toBe("#1b1b19");
    expect(tokenHex("brand-identity", "light")).toBe("#a65544");
    expect(tokenHex("brand-identity", "dark")).toBe("#c06a58");
  });
});

function linearChannel(hexColor: string, offset: number): number {
  const c = Number.parseInt(hexColor.slice(offset, offset + 2), 16) / 255;

  return c <= 0.039_28 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hexColor: string): number {
  return (
    0.2126 * linearChannel(hexColor, 1) +
    0.7152 * linearChannel(hexColor, 3) +
    0.0722 * linearChannel(hexColor, 5)
  );
}

function contrast(a: string, b: string): number {
  const lighter = Math.max(luminance(a), luminance(b));
  const darker = Math.min(luminance(a), luminance(b));

  return (lighter + 0.05) / (darker + 0.05);
}

describe("priority colours", () => {
  it.each(["light", "dark"] as const)(
    "draws Urgent readable as text on every row surface, in %s",
    (scheme) => {
      const urgent = tokenHex("priority-urgent", scheme);
      const surfaces = [
        "surface-primary",
        "surface-secondary",
        "surface-tertiary",
        "surface-sidebar",
        "surface-hover",
      ];

      for (const surface of surfaces) {
        expect(contrast(urgent, tokenHex(surface, scheme))).toBeGreaterThanOrEqual(4.5);
      }
      expect(urgent).not.toBe(tokenHex("status-overdue", scheme));
    }
  );
});

describe("text contrast", () => {
  it.each(["light", "dark"] as const)(
    "keeps the faintest readable text at 4.5:1 on every row surface, hovered and inset too, in %s",
    (scheme) => {
      const tertiary = tokenHex("text-tertiary", scheme);
      const surfaces = [
        "surface-primary",
        "surface-secondary",
        "surface-tertiary",
        "surface-sidebar",
        "surface-elevated",
        "surface-hover",
        "surface-inset",
      ];

      for (const surface of surfaces) {
        expect(contrast(tertiary, tokenHex(surface, scheme))).toBeGreaterThanOrEqual(4.5);
      }
    }
  );
});

/** A token drawn over a flat ground, as the eye sees it: a translucent fill composited in. */
function over(
  name: string,
  ground: string,
  scheme: ColorScheme,
  contrast: Contrast = "standard"
): string {
  const fill = resolveColor(tokenValue(name, scheme, contrast) as ColorValue, scheme);
  const base = resolveColor(tokenValue(ground, scheme) as ColorValue, scheme);
  const channel = (top: number, bottom: number) =>
    Math.round((top * fill.a + bottom * (1 - fill.a)) * 255)
      .toString(16)
      .padStart(2, "0");

  return `#${channel(fill.r, base.r)}${channel(fill.g, base.g)}${channel(fill.b, base.b)}`;
}

describe("the Mac's grounds", () => {
  it.each(["light", "dark"] as const)(
    "sets the sidebar a visible step off the content ground, with hover and selection showing on it, in %s",
    (scheme) => {
      const sidebar = tokenHex("surface-sidebar", scheme);

      expect(contrast(sidebar, tokenHex("surface-content", scheme))).toBeGreaterThanOrEqual(1.05);
      expect(
        contrast(sidebar, over("surface-hover-fill", "surface-sidebar", scheme))
      ).toBeGreaterThanOrEqual(1.04);
      expect(
        contrast(sidebar, over("surface-sidebar-selected", "surface-sidebar", scheme))
      ).toBeGreaterThanOrEqual(1.04);
    }
  );

  it.each(["light", "dark"] as const)(
    "keeps a raised control's label, its destructive word and its chevron readable on it, in %s",
    (scheme) => {
      const raised = tokenHex("surface-raised", scheme);

      expect(contrast(tokenHex("text-primary", scheme), raised)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(tokenHex("text-destructive-raised", scheme), raised)).toBeGreaterThanOrEqual(
        4.5
      );
      expect(contrast(tokenHex("text-tertiary", scheme), raised)).toBeGreaterThanOrEqual(3);
    }
  );

  it("lifts a dark raised control a clear step off the chip-filled track it sits in", () => {
    const track = over("surface-chip", "surface-content", "dark");

    expect(contrast(tokenHex("surface-raised", "dark"), track)).toBeGreaterThanOrEqual(1.5);
  });

  it.each(["light", "dark"] as const)(
    "draws a hovered list row lighter than the selected one, in %s",
    (scheme) => {
      const ground = tokenHex("surface-content", scheme);
      const hovered = contrast(over("surface-row-hover", "surface-content", scheme), ground);
      const selected = contrast(over("surface-row-selected", "surface-content", scheme), ground);

      expect(hovered).toBeGreaterThan(1);
      expect(hovered).toBeLessThan(selected);
    }
  );

  it("lifts dark surfaces as they come forward", () => {
    const content = luminance(tokenHex("surface-content", "dark"));
    const sidebar = luminance(tokenHex("surface-sidebar", "dark"));
    const popover = luminance(tokenHex("surface-popover", "dark"));

    expect(content).toBeLessThan(sidebar);
    expect(sidebar).toBeLessThan(popover);
  });

  const grounds: readonly (readonly [string, string])[] = [
    ["surface-content", "surface-content"],
    ["surface-sidebar", "surface-sidebar"],
    ["surface-popover", "surface-popover"],
    ["surface-chip", "surface-content"],
    ["surface-hover-fill", "surface-content"],
    ["surface-hover-fill", "surface-sidebar"],
    ["surface-content-hover", "surface-content"],
    ["surface-row-hover", "surface-content"],
    ["surface-popover-hover", "surface-popover"],
    ["surface-popover-hover", "surface-content"],
    ["surface-row-selected", "surface-content"],
    ["surface-sidebar-selected", "surface-sidebar"],
  ];

  it.each(["light", "dark"] as const)(
    "keeps primary, secondary and tertiary text at 4.5:1 on every ground and fill, in %s",
    (scheme) => {
      const failures = grounds.flatMap(([fill, ground]) => {
        const drawn = over(fill, ground, scheme);
        return ["text-primary", "text-secondary", "text-tertiary"]
          .map((text) => ({ ratio: contrast(tokenHex(text, scheme), drawn), text }))
          .filter(({ ratio }) => ratio < 4.5)
          .map(({ ratio, text }) => `${text} on ${fill} over ${ground}: ${ratio.toFixed(2)}`);
      });

      expect(failures).toEqual([]);
    }
  );

  it.each(["light", "dark"] as const)(
    "keeps a date due soon, overdue or on now at 4.5:1 on every ground and fill it is drawn on, in %s",
    (scheme) => {
      const failures = grounds.flatMap(([fill, ground]) => {
        const drawn = over(fill, ground, scheme);
        return ["text-due-soon", "text-overdue", "text-now"]
          .map((text) => ({ ratio: contrast(tokenHex(text, scheme), drawn), text }))
          .filter(({ ratio }) => ratio < 4.5)
          .map(({ ratio, text }) => `${text} on ${fill} over ${ground}: ${ratio.toFixed(2)}`);
      });

      expect(failures).toEqual([]);
    }
  );
});

describe("smart-list icons", () => {
  it.each(["light", "dark"] as const)(
    "draws each icon at 3:1 against the sidebar and its selection, in %s",
    (scheme) => {
      const grounds = [
        tokenHex("surface-sidebar", scheme),
        over("surface-hover-fill", "surface-sidebar", scheme),
        over("surface-sidebar-selected", "surface-sidebar", scheme),
      ];
      const failures = ["icon-today", "icon-upcoming", "icon-inbox"].flatMap((icon) =>
        grounds
          .map((ground) => ({ ground, ratio: contrast(tokenHex(icon, scheme), ground) }))
          .filter(({ ratio }) => ratio < 3)
          .map(({ ground, ratio }) => `${icon} on ${ground}: ${ratio.toFixed(2)}`)
      );

      expect(failures).toEqual([]);
    }
  );
});

describe("type scale", () => {
  const SCALE = new Set([11, 12, 13, 14, 15, 18, 22, 28]);

  it("names only the scale's sizes, at weight 400, 500 or 600", () => {
    const group = SEMANTIC_GROUPS.find((g) => g.comment?.[0]?.startsWith("Type scale"));
    const steps = (group?.tokens ?? []).map((t) => t.value);

    expect(steps.length).toBeGreaterThan(0);
    for (const step of steps) {
      if (step.kind !== "type") throw new Error(`${step.kind} in the type scale`);
      expect(SCALE.has(step.sizePx)).toBe(true);
      expect([400, 500, 600]).toContain(step.weight);
    }
  });
});

describe("control edges", () => {
  it("draws an unchecked control at 3:1 against the dark grounds and popovers", () => {
    const control = tokenHex("border-control", "dark");

    for (const surface of [
      "surface-primary",
      "surface-elevated",
      "surface-content",
      "surface-popover",
    ]) {
      expect(contrast(control, tokenHex(surface, "dark"))).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("Increase Contrast", () => {
  const contrasted = [...SEMANTIC_TOKENS.values()].filter((t) => t.contrast).map((t) => t.name);
  const grounds: readonly (readonly [string, string])[] = [
    ["surface-content", "surface-content"],
    ["surface-sidebar", "surface-sidebar"],
    ["surface-popover", "surface-popover"],
    ["surface-row-selected", "surface-content"],
    ["surface-sidebar-selected", "surface-sidebar"],
  ];

  it("overrides tertiary and disabled text and every border", () => {
    expect(contrasted).toEqual([
      "text-tertiary",
      "text-disabled",
      "border-primary",
      "border-secondary",
      "border-subtle",
      "border-control",
      "border-hairline",
      "border-hairline-strong",
      "border-grid",
    ]);
  });

  it.each(["light", "dark"] as const)(
    "draws each overridden token further from the content ground than it was, in %s",
    (scheme) => {
      const ground = tokenHex("surface-content", scheme);
      const weaker = contrasted.filter((name) => {
        const standard = contrast(over(name, "surface-content", scheme), ground);
        const more = contrast(over(name, "surface-content", scheme, "more"), ground);
        return more <= standard;
      });

      expect(weaker).toEqual([]);
    }
  );

  it.each(["light", "dark"] as const)(
    "draws an unchecked control at 3:1 and disabled text at 4.5:1 on every ground and selection, in %s",
    (scheme) => {
      const control = tokenHex("border-control", scheme, "more");
      const disabled = tokenHex("text-disabled", scheme, "more");
      const failures = grounds.flatMap(([fill, ground]) => {
        const drawn = over(fill, ground, scheme);
        const controlRatio = contrast(control, drawn);
        const disabledRatio = contrast(disabled, drawn);
        return [
          ...(controlRatio < 3 ? [`control on ${fill}: ${controlRatio.toFixed(2)}`] : []),
          ...(disabledRatio < 4.5 ? [`disabled on ${fill}: ${disabledRatio.toFixed(2)}`] : []),
        ];
      });

      expect(failures).toEqual([]);
    }
  );

  it("emits the overrides for both schemes inside the contrast media query, after the dark block", () => {
    const css = renderTokenCss();
    const media = css.indexOf("@media (prefers-contrast: more) {");

    expect(media).toBeGreaterThan(css.indexOf(".dark {"));
    expect(css.slice(media)).toContain("  :root {\n    --text-tertiary: #53524f;");
    expect(css.slice(media)).toContain("  .dark {\n    --text-tertiary: #bcbbb6;");
  });
});

describe("tier discipline", () => {
  it("reaches primitives only through modelled refs, never through raw CSS", () => {
    for (const value of semanticValues.flatMap(walk)) {
      for (const field of Object.values(value)) {
        if (typeof field !== "string") continue;
        expect(field).not.toContain("var(");
        expect(field).not.toContain("--");
        expect(field).not.toContain("color-mix(");
      }
    }
  });

  it("points every ref at a token that exists", () => {
    for (const value of semanticValues.flatMap(walk)) {
      if (value.kind !== "ref") continue;
      expect(PRIMITIVES.has(value.token) || SEMANTIC_TOKENS.has(value.token)).toBe(true);
    }
  });

  it("keeps the Tailwind bridge pointed at semantic tokens only", () => {
    for (const group of TAILWIND_ALIAS_GROUPS) {
      for (const alias of group.aliases) {
        expect(SEMANTIC_TOKENS.has(alias.from)).toBe(true);
        expect(PRIMITIVES.has(alias.from)).toBe(false);
      }
    }
  });

  it("declares each token name exactly once", () => {
    const names = SEMANTIC_GROUPS.flatMap((g) => g.tokens.map((t) => t.name));
    expect(new Set(names).size).toBe(names.length);
  });
});
