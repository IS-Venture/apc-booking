import { describe, it, expect } from "vitest";
import { apptPalette, apptVars, contrast, mix, parseHex, toHex, ARTIST_SWATCHES } from "@/lib/colors";

const rgb = (h: string) => parseHex(h)!;

describe("colour helpers", () => {
  it("parses short and long hex, rejects junk", () => {
    expect(parseHex("#fff")).toEqual([255, 255, 255]);
    expect(parseHex("af52de")).toEqual([175, 82, 222]);
    expect(parseHex("red")).toBeNull();
    expect(parseHex("#12345")).toBeNull();
  });

  it("round-trips and mixes", () => {
    expect(toHex(rgb("#af52de"))).toBe("#af52de");
    expect(toHex(mix([0, 0, 0], [255, 255, 255], 0.5))).toBe("#808080");
  });

  it("computes WCAG contrast", () => {
    expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21, 0);
    expect(contrast(rgb("#777"), rgb("#777"))).toBe(1);
  });
});

describe("apptPalette", () => {
  // the swatches, the old muted seed colours, and extremes the colour picker allows
  const colors = [...ARTIST_SWATCHES, "#1f1a17", "#a47e5b", "#7a8b6f", "#b5838d", "#000000", "#ffffff", "#ffff00"];

  it.each(colors)("keeps text readable on %s in light and dark mode", (c) => {
    const p = apptPalette(c);
    expect(p.solid).toBe(toHex(rgb(c)));
    expect(contrast(rgb(p.text), rgb(p.tint))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(rgb(p.text), rgb(p.doneTint))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(rgb(p.textDark), rgb(p.tintDark))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(rgb(p.textDark), rgb(p.doneTintDark))).toBeGreaterThanOrEqual(4.5);
  });

  it("makes light tints light and dark tints dark", () => {
    const p = apptPalette("#32ade6");
    expect(contrast(rgb(p.tint), [255, 255, 255])).toBeLessThan(1.6);
    expect(contrast(rgb(p.tintDark), [0, 0, 0])).toBeLessThan(3);
    // a finished appointment is paler than an upcoming one
    expect(contrast(rgb(p.doneTint), [255, 255, 255])).toBeLessThan(contrast(rgb(p.tint), [255, 255, 255]));
  });

  it("falls back for a colour it cannot read", () => {
    expect(apptPalette("not a colour").solid).toBe("#b08968");
  });

  it("exposes the palette as CSS variables", () => {
    const v = apptVars("#34c759") as Record<string, string>;
    expect(v["--c"]).toBe("#34c759");
    expect(Object.keys(v)).toEqual(["--c", "--c-tint", "--c-done", "--c-text", "--c-tint-d", "--c-done-d", "--c-text-d"]);
  });
});
