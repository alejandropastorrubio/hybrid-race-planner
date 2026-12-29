import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");

/** The colours of one theme: the first :root block is the light one, the second the dark one. */
function theme(position: number): Record<string, string> {
  const block = [...css.matchAll(/:root\s*\{([^}]*)\}/g)][position]?.[1] ?? "";
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1]!, m[2]!]));
}

// Contrast ratio from WCAG 2.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high! + 0.05) / (low! + 0.05);
}

describe.each([
  ["light", theme(0)],
  ["dark", theme(1)],
])("%s colours", (_name, colours) => {
  // Text needs 4.5:1. Borders of fields and the focus ring need 3:1.
  it.each([
    ["ink", "background", 4.5],
    ["ink", "surface", 4.5],
    ["ink", "warning-bg", 4.5],
    ["muted", "background", 4.5],
    ["muted", "surface", 4.5],
    ["error", "surface", 4.5],
    ["background", "accent", 4.5],
    ["accent", "surface", 3],
    ["accent", "background", 3],
  ] as const)("%s on %s has a contrast of at least %s:1", (front, back, least) => {
    expect(contrast(colours[front]!, colours[back]!)).toBeGreaterThanOrEqual(least);
  });
});

// The band at the top has the same colours in both themes.
describe("the band", () => {
  const colours = theme(0);
  it.each([
    ["band-ink", 4.5],
    ["band-muted", 4.5],
    ["band-accent", 3],
  ] as const)("%s has a contrast of at least %s:1", (front, least) => {
    expect(contrast(colours[front]!, colours.band!)).toBeGreaterThanOrEqual(least);
  });
});
