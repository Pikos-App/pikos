// Token values are data, never CSS strings, so a non-CSS renderer can consume `tokens.ts`
// without parsing CSS.
//
// Relative imports in this package keep the `.ts` extension: scripts/gen-ui-tokens.mjs
// loads these modules straight from Node, whose ESM resolver needs the real filename.

/** The two schemes the app renders in. `light` is also the base for anything unthemed. */
export type ColorScheme = "dark" | "light";

/** The system's contrast setting, as `prefers-contrast` reads it; `more` is Increase Contrast. */
export type Contrast = "more" | "standard";

export interface HexColor {
  readonly kind: "hex";
  /** Lowercase `#rrggbb`. */
  readonly hex: string;
}

export interface RgbaColor {
  readonly kind: "rgba";
  readonly r: number;
  readonly g: number;
  readonly b: number;
  /** 0–1. */
  readonly a: number;
}

export interface TransparentColor {
  readonly kind: "transparent";
}

/**
 * A reference to another token by name — `surface-primary`, `color-brand-500`.
 * Modelled explicitly so a non-CSS renderer can resolve it instead of meeting a
 * `var(--…)` string it has no way to interpret.
 */
export interface ColorRef {
  readonly kind: "ref";
  readonly token: string;
}

/** `from` blended `percent`% into `to`. */
export interface ColorMix {
  readonly kind: "mix";
  readonly space: "oklch" | "srgb";
  readonly from: ColorValue;
  readonly percent: number;
  readonly to: ColorValue;
}

export type ColorValue = ColorMix | ColorRef | HexColor | RgbaColor | TransparentColor;

/** Offsets, blur and spread are px; a zero renders unitless. */
export interface ShadowLayer {
  readonly x: number;
  readonly y: number;
  readonly blur: number;
  readonly spread: number;
  readonly color: ColorValue;
}

export interface ShadowValue {
  readonly kind: "shadow";
  readonly layers: readonly ShadowLayer[];
}

export type FontFamilyName = "display" | "mono" | "sans";

/** Family names in fallback order, unquoted — the renderer adds quoting. */
export interface FontStackValue {
  readonly kind: "fontStack";
  readonly families: readonly string[];
}

export interface TypeStyleValue {
  readonly kind: "type";
  readonly weight: number;
  readonly sizePx: number;
  /** Unitless multiplier. */
  readonly lineHeight: number;
  readonly family: FontFamilyName;
}

export interface LengthValue {
  readonly kind: "length";
  readonly value: number;
  readonly unit: "em" | "px";
}

export interface DurationValue {
  readonly kind: "duration";
  readonly ms: number;
}

/** A CSS `<easing-function>`, written as CSS spells it. */
export interface EasingValue {
  readonly kind: "easing";
  readonly curve: string;
}

export type TokenValue =
  | ColorValue
  | DurationValue
  | EasingValue
  | FontStackValue
  | LengthValue
  | ShadowValue
  | TypeStyleValue;

export interface TokenDefinition {
  /** CSS custom-property name without the leading `--`. */
  readonly name: string;
  /** The light-scheme value — and the value in both schemes when `dark` is absent. */
  readonly value: TokenValue;
  /** Present only when the dark scheme overrides the token. */
  readonly dark?: TokenValue;
  /**
   * Present only when Increase Contrast overrides the token. It names both schemes, since the
   * contrast block's `:root` sits after `.dark` at the same specificity and would win in dark too.
   */
  readonly contrast?: { readonly light: TokenValue; readonly dark: TokenValue };
  /** Note rendered above the declaration in the light block. */
  readonly doc?: string;
}

export interface TokenGroup {
  /**
   * Banner lines for this group. `null` continues the previous group with no banner and no
   * blank line, so several groups read as one block in the light scheme while the dark scheme
   * labels the subsets it overrides.
   */
  readonly comment: readonly string[] | null;
  readonly darkComment?: readonly string[] | null;
  readonly tokens: readonly TokenDefinition[];
}

/** One `--color-x: var(--y)` mapping in the Tailwind bridge. */
export interface TailwindAlias {
  /** Tailwind color name — becomes `--color-<name>`. */
  readonly name: string;
  /** The token it points at. */
  readonly from: string;
}

export interface TailwindAliasGroup {
  readonly comment: readonly string[];
  readonly aliases: readonly TailwindAlias[];
}

export const hex = (value: string): HexColor => ({ hex: value, kind: "hex" });

export const rgba = (r: number, g: number, b: number, a: number): RgbaColor => ({
  a,
  b,
  g,
  kind: "rgba",
  r,
});

export const transparent: TransparentColor = { kind: "transparent" };

export const ref = (token: string): ColorRef => ({ kind: "ref", token });

export const mix = (
  space: ColorMix["space"],
  from: ColorValue,
  percent: number,
  to: ColorValue
): ColorMix => ({ from, kind: "mix", percent, space, to });

export const shadow = (...layers: readonly ShadowLayer[]): ShadowValue => ({
  kind: "shadow",
  layers,
});

export const layer = (
  x: number,
  y: number,
  blur: number,
  spread: number,
  color: ColorValue
): ShadowLayer => ({ blur, color, spread, x, y });

export const fontStack = (families: readonly string[]): FontStackValue => ({
  families,
  kind: "fontStack",
});

export const typeStyle = (
  weight: number,
  sizePx: number,
  lineHeight: number,
  family: FontFamilyName
): TypeStyleValue => ({ family, kind: "type", lineHeight, sizePx, weight });

export const px = (value: number): LengthValue => ({ kind: "length", unit: "px", value });

export const em = (value: number): LengthValue => ({ kind: "length", unit: "em", value });

export const duration = (ms: number): DurationValue => ({ kind: "duration", ms });

export const easing = (curve: string): EasingValue => ({ curve, kind: "easing" });

export function isColorValue(value: TokenValue): value is ColorValue {
  return (
    value.kind === "hex" ||
    value.kind === "rgba" ||
    value.kind === "transparent" ||
    value.kind === "ref" ||
    value.kind === "mix"
  );
}
