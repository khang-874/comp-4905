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

export function servedLabel(served: number, levels: { name: string }[]): string {
  if (served === 0) return `${levels[0]?.name ?? "cache"} hit`;
  if (served >= levels.length) return levels.length > 1 ? "memory (missed every level)" : "miss";
  return `${levels[served].name} hit`;
}

export function hexToRgb(hex: string): [number, number, number] {
  const v = parseInt(hex.slice(1), 16);
  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

export function legendHtml(levels: { name: string }[]): string {
  const items: string[] = [];
  for (let s = 0; s <= levels.length; s++)
    items.push(`<span><i style="background:${servedColor(s, levels.length)}"></i>${servedLabel(s, levels)}</span>`);
  return items.join("");
}

const tip = () => document.getElementById("tooltip")!;

export function showTip(html: string, x: number, y: number): void {
  const el = tip();
  el.innerHTML = html;
  el.hidden = false;
  const r = el.getBoundingClientRect();
  el.style.left = `${Math.min(x + 14, window.innerWidth - r.width - 8)}px`;
  el.style.top = `${Math.min(y + 14, window.innerHeight - r.height - 8)}px`;
}

export function hideTip(): void {
  tip().hidden = true;
}

export function bytes(n: number): string {
  if (n >= 1 << 30) return `${+(n / (1 << 30)).toFixed(1)} GiB`;
  if (n >= 1 << 20) return `${+(n / (1 << 20)).toFixed(1)} MiB`;
  if (n >= 1 << 10) return `${+(n / (1 << 10)).toFixed(1)} KiB`;
  return `${n} B`;
}

// Which field of a node an access at byte `offset` touches (2D node layout).
export function fieldName(offset: number, size: number, nodeBytes: number): string {
  if (size >= nodeBytes) return "whole node";
  if (offset < 16) return "header (cell, level)";
  if (offset < 24) return "parent pointer";
  if (offset < 32) return "down pointer";
  return `child pointer ${Math.floor((offset - 32) / 8)}`;
}
