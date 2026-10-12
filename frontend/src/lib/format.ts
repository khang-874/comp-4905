// Text for numbers and trace details, shared by the views.

export function servedLabel(served: number, levels: { name: string }[]): string {
  if (served === 0) return `${levels[0]?.name ?? "cache"} hit`;
  if (served >= levels.length) return levels.length > 1 ? "memory (missed every level)" : "miss";
  return `${levels[served].name} hit`;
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

export const fmt = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));
export const fmtN = (n: number) =>
  n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : String(n);
