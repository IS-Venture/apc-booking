/**
 * Calendar colours derived from an artist's colour (`artists.color`, any hex the studio picks).
 * Pure functions: the board puts the results in CSS variables, and the light/dark choice is made in CSS.
 */

export type Rgb = [number, number, number];

/** Bright, distinct colours offered as swatches when picking an artist's colour. */
export const ARTIST_SWATCHES = ["#af52de", "#ff9500", "#00c7be", "#f0509f", "#32ade6", "#34c759", "#ffcc00", "#ff3b30", "#5ac8fa", "#a2845e"] as const;

const DARK_SURFACE: Rgb = [0x1c, 0x1c, 0x1e];
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
const FALLBACK = "#b08968";

export function parseHex(hex: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}

export function toHex([r, g, b]: Rgb): string {
  return "#" + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");
}

/** `t` = 0 gives `a`, 1 gives `b`. */
export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const ch = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

/** WCAG contrast ratio, 1–21. */
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** Moves `from` towards `to` in small steps until it reads at 4.5:1 on every background. */
function readable(from: Rgb, to: Rgb, start: number, backgrounds: Rgb[]): Rgb {
  for (let t = start; t < 1; t += 0.04) {
    const c = mix(from, to, t);
    if (backgrounds.every((bg) => contrast(c, bg) >= 4.5)) return c;
  }
  return to;
}

export type ApptPalette = {
  /** the artist's colour: side bar, dots */
  solid: string;
  /** light mode: block background, finished-block background, text on both */
  tint: string; doneTint: string; text: string;
  /** dark mode */
  tintDark: string; doneTintDark: string; textDark: string;
};

/** Light and dark tints of an artist colour, with text that keeps 4.5:1 contrast on them. */
export function apptPalette(color: string): ApptPalette {
  const solid = parseHex(color) ?? parseHex(FALLBACK)!;
  const tint = mix(solid, WHITE, 0.73);
  const doneTint = mix(tint, WHITE, 0.55);
  const text = readable(solid, BLACK, 0.3, [tint, doneTint]);
  const tintDark = mix(DARK_SURFACE, solid, 0.32);
  const doneTintDark = mix(DARK_SURFACE, solid, 0.16);
  const textDark = readable(solid, WHITE, 0.55, [tintDark, doneTintDark]);
  return {
    solid: toHex(solid), tint: toHex(tint), doneTint: toHex(doneTint), text: toHex(text),
    tintDark: toHex(tintDark), doneTintDark: toHex(doneTintDark), textDark: toHex(textDark),
  };
}

/** The palette as CSS variables for an element with the `appt-c` class (see globals.css). */
export function apptVars(color: string): React.CSSProperties {
  const p = apptPalette(color);
  return {
    "--c": p.solid, "--c-tint": p.tint, "--c-done": p.doneTint, "--c-text": p.text,
    "--c-tint-d": p.tintDark, "--c-done-d": p.doneTintDark, "--c-text-d": p.textDark,
  } as React.CSSProperties;
}
