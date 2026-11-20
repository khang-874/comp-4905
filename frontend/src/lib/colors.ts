// Colour roles. Cache outcome and miss counts are ordered quantities, so
// both use one blue ramp, light (cheap) to dark (expensive). Series in the
// line charts use the categorical slots, in this fixed order.

export const SURFACE = "#fcfcfb";
export const INK = "#0b0b0b";
export const INK_2 = "#52514e";
export const GRID = "#e6e5df";
export const IDLE = "#d2d1cb"; // nodes and blocks the trace never touched
export const PATH = "#eb6834"; // the selected operation

const RAMP = ["#86b6ef", "#5598e7", "#2a78d6", "#1c5cab", "#0d366b"];

// Skip level: a green ramp (blue is the cache outcome), pale for level 0 up to dark for the top level.
const LEVEL_RAMP = ["#cfeedf", "#7ad0ab", "#1baf7a", "#0f7d57", "#0a4a34"];

export const SERIES = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#6250d6", "#e34948"];

// t in [0, 1] -> ramp colour.
export function ramp(t: number): string {
  const i = Math.round(Math.min(1, Math.max(0, t)) * (RAMP.length - 1));
  return RAMP[i];
}

// Colour for "served by cache level `served`", where `memory` means a miss everywhere.
export function servedColor(served: number, memory: number): string {
  return ramp(memory === 0 ? 1 : served / memory);
}

export function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

const hex2 = (v: number) =>
  Math.round(v * 255)
    .toString(16)
    .padStart(2, "0");

// Skip level `level` of `levels` (0 = every point) -> a colour along the level ramp, so that a tower, which climbs
// from level 0 up, reads as a gradient.
export function levelColor(level: number, levels: number): string {
  const t = levels <= 1 ? 0 : Math.min(1, Math.max(0, level / (levels - 1)));
  const x = t * (LEVEL_RAMP.length - 1);
  const i = Math.min(LEVEL_RAMP.length - 2, Math.floor(x));
  const a = hexToRgb(LEVEL_RAMP[i]);
  const b = hexToRgb(LEVEL_RAMP[i + 1]);
  const f = x - i;
  return `#${[0, 1, 2].map((c) => hex2(a[c] + (b[c] - a[c]) * f)).join("")}`;
}

// Tower number (consecutive towers in memory) -> a categorical colour; neighbours always differ.
export const towerColor = (tower: number) => SERIES[tower % SERIES.length];
