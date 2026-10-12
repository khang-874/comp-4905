// Geometry of the node diagram in world units (y grows upward, so depth is -y).
// Pure: the three.js component only uploads what is computed here.

import type { TreeLayout } from "./treeLayout";

export const DX = 30;
export const DY = 46;
export const R = 9;
export const PAD = 16;

export const worldX = (x: number) => x * DX;
export const worldY = (y: number) => -y * DY;

// Two vertices (x, y, z) per parent-child edge.
export function edgePositions(layout: TreeLayout): Float32Array {
  const at = new Map(layout.nodes.map((n) => [n.row, n]));
  const out: number[] = [];
  for (const n of layout.nodes) {
    const p = at.get(n.parent);
    if (p) out.push(worldX(p.x), worldY(p.y), 0, worldX(n.x), worldY(n.y), 0);
  }
  return new Float32Array(out);
}

// Orthographic camera that shows the whole diagram: centre and zoom (pixels per world unit).
export function fitCamera(layout: TreeLayout, w: number, h: number) {
  const ww = Math.max(layout.width - 1, 0) * DX + 2 * PAD;
  const wh = Math.max(layout.height - 1, 0) * DY + 2 * PAD;
  const zoom = w > 0 && h > 0 ? Math.min(w / ww, h / wh, 2) : 1;
  return { cx: (Math.max(layout.width - 1, 0) * DX) / 2, cy: -(Math.max(layout.height - 1, 0) * DY) / 2, zoom };
}

// Is the world point inside the camera's view (with a margin in pixels)?
export function inView(
  cam: { cx: number; cy: number; zoom: number },
  w: number,
  h: number,
  x: number,
  y: number,
  margin = 20,
): boolean {
  return Math.abs(x - cam.cx) * cam.zoom <= w / 2 - margin && Math.abs(y - cam.cy) * cam.zoom <= h / 2 - margin;
}
