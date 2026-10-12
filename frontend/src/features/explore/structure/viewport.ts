// Zoom and pan for a square view of unit space. A unit point (u, v) shows at
// screen pixel (u * size * k + tx, v * size * k + ty). Nothing here touches React.

export interface View {
  k: number; // zoom, 1 = the whole square fits
  tx: number; // pixel offset of unit (0, 0)
  ty: number;
}

export const HOME: View = { k: 1, tx: 0, ty: 0 };
export const MAX_ZOOM = 200;

// Keep the square covering the view: no empty space past its edges.
export function clampView(v: View, size: number): View {
  const k = Math.min(MAX_ZOOM, Math.max(1, v.k));
  const lo = size - size * k; // <= 0
  return { k, tx: Math.min(0, Math.max(lo, v.tx)), ty: Math.min(0, Math.max(lo, v.ty)) };
}

// Scale by `factor` keeping the unit point under pixel (px, py) fixed.
export function zoomAt(v: View, px: number, py: number, factor: number, size: number): View {
  const k = Math.min(MAX_ZOOM, Math.max(1, v.k * factor));
  const f = k / v.k;
  return clampView({ k, tx: px - (px - v.tx) * f, ty: py - (py - v.ty) * f }, size);
}

export function panBy(v: View, dx: number, dy: number, size: number): View {
  return clampView({ ...v, tx: v.tx + dx, ty: v.ty + dy }, size);
}

// Pixel (relative to the canvas) to unit space.
export function toUnit(v: View, px: number, py: number, size: number): [number, number] {
  return [(px - v.tx) / (size * v.k), (py - v.ty) / (size * v.k)];
}
