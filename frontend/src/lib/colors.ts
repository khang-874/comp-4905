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
