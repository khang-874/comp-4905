// Canvas drawing for one skip level. Unit space ([0, 1) on both axes) maps to a
// square of `size` pixels; nothing here touches React.

import type { TreeColumns } from "@/api/client";
import { GRID, IDLE, INK_2, PATH, ramp } from "@/lib/colors";
import { cellRect } from "./layout";
import { HOME, type View } from "./viewport";

export interface LevelStyle {
  // Per node row: colour when the trace touched it. Missing = IDLE.
  hot: Map<number, string> | null;
  hover: number;
  selected: number;
  opRows: number[]; // nodes of this level the operation has read up to the current step; drawn filled
  opPoint: [number, number] | null;
  opBox: [number, number, number, number] | null;
  currentRow: number;
}

export const LEAF_PX = 5; // diameter in pixels of a leaf

// Log-scaled blue ramp by miss count, as the other views use. Rows the trace never touched are absent.
export function missColors(sim: { by_node: { id: number[]; misses: number[] } }, nodeRow: Map<number, number>) {
  let max = 1;
  for (const m of sim.by_node.misses) max = Math.max(max, m);
  const out = new Map<number, string>();
  sim.by_node.id.forEach((id, i) => {
    const row = nodeRow.get(id);
    if (row !== undefined) out.set(row, ramp(Math.log1p(sim.by_node.misses[i]) / Math.log1p(max)));
  });
  return out;
}

export function drawLevel(
  ctx: CanvasRenderingContext2D,
  t: TreeColumns,
  rows: number[], // the level's nodes in replay order
  count: number, // how many of them exist yet
  size: number,
  st: LevelStyle,
  view: View = HOME,
): void {
  // The caller has set the device-pixel-ratio transform; the view is applied on top of it.
  const { k, tx, ty } = view;
  const s = size * k; // unit space to pixels
  ctx.save();
  ctx.clearRect(0, 0, size, size);
  ctx.beginPath();
  ctx.rect(0, 0, size, size);
  ctx.clip();
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  ctx.strokeRect(tx + 0.5, ty + 0.5, s - 1, s - 1);

  const colour = (row: number) => st.hot?.get(row) ?? (st.hot ? IDLE : INK_2);
  const leafPx = LEAF_PX;
  const ring = leafPx / 2 + 3;
  // Unit-space rectangle on screen, to skip what cannot be seen.
  const u0 = -tx / s,
    v0 = -ty / s,
    u1 = (size - tx) / s,
    v1 = (size - ty) / s;
  for (let i = 0; i < count; i++) {
    const row = rows[i];
    const c = cellRect(t, row);
    if (c.x > u1 || c.y > v1 || c.x + c.size < u0 || c.y + c.size < v0) continue;
    const col = colour(row);
    if (c.size === 0) {
      ctx.fillStyle = col;
      ctx.fillRect(c.x * s + tx - leafPx / 2, c.y * s + ty - leafPx / 2, leafPx, leafPx);
    } else {
      const w = c.size * s;
      if (w < 0.5) continue;
      ctx.strokeStyle = col;
      ctx.lineWidth = 1;
      ctx.strokeRect(c.x * s + tx + 0.5, c.y * s + ty + 0.5, Math.max(w - 1, 1), Math.max(w - 1, 1));
    }
  }

  const mark = (row: number, width: number) => {
    if (row < 0) return;
    const c = cellRect(t, row);
    ctx.strokeStyle = PATH;
    ctx.lineWidth = width;
    if (c.size === 0) {
      ctx.beginPath();
      ctx.arc(c.x * s + tx, c.y * s + ty, ring, 0, Math.PI * 2);
      ctx.stroke();
    } else ctx.strokeRect(c.x * s + tx, c.y * s + ty, c.size * s, c.size * s);
  };
  mark(st.hover, 2);
  mark(st.selected, 3);

  // The selected operation, on this level only.
  if (st.opBox) {
    const [x0, y0, x1, y1] = st.opBox;
    ctx.strokeStyle = PATH;
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 * s + tx, y0 * s + ty, (x1 - x0) * s, (y1 - y0) * s);
  }
  // The cells the operation has read so far, filled; the current one is outlined below.
  if (st.opRows.length) {
    ctx.fillStyle = PATH;
    ctx.strokeStyle = PATH;
    ctx.lineWidth = 1;
    for (const row of new Set(st.opRows)) {
      const c = cellRect(t, row);
      if (c.size === 0) {
        ctx.fillRect(c.x * s + tx - leafPx / 2 - 1, c.y * s + ty - leafPx / 2 - 1, leafPx + 2, leafPx + 2);
      } else {
        const w = c.size * s;
        ctx.globalAlpha = 0.15;
        ctx.fillRect(c.x * s + tx, c.y * s + ty, w, w);
        ctx.globalAlpha = 1;
        ctx.strokeRect(c.x * s + tx + 0.5, c.y * s + ty + 0.5, Math.max(w - 1, 1), Math.max(w - 1, 1));
      }
    }
  }
  if (st.opPoint) {
    ctx.fillStyle = PATH;
    ctx.beginPath();
    ctx.arc(st.opPoint[0] * s + tx, st.opPoint[1] * s + ty, Math.max(3.5, leafPx / 2 + 1), 0, Math.PI * 2);
    ctx.fill();
  }
  mark(st.currentRow, 3);
  ctx.restore();
}

// A small, cached picture of a whole level for the minimap: large cells and a sample of the leaves.
export function drawThumbnail(ctx: CanvasRenderingContext2D, t: TreeColumns, rows: number[], size: number): void {
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = INK_2;
  ctx.fillStyle = INK_2;
  ctx.lineWidth = 1;
  const stride = Math.max(1, Math.floor(rows.length / 1500));
  for (let i = 0; i < rows.length; i += 1) {
    const c = cellRect(t, rows[i]);
    if (c.size === 0) {
      if (i % stride === 0) ctx.fillRect(c.x * size, c.y * size, 1, 1);
    } else if (c.size * size >= 2) {
      ctx.strokeRect(c.x * size + 0.5, c.y * size + 0.5, c.size * size - 1, c.size * size - 1);
    }
  }
}
