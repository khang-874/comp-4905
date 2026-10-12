// Vertex data for the 3D view: one plane per skip level, quadtree cells as
// squares on their plane, leaves as dots. No three.js here, only arrays.

import type { Events, OpInfo, TreeDump } from "@/api/client";

export const HEIGHT = 0.9; // height of the whole stack; the plane is 1 x 1
export const MAX_DRAWN_LEAVES = 400000;
export const CELL_VERTS = 8; // four edges as line segments

export type Vec3 = [number, number, number];

export interface LevelArrays {
  cellPos: Float32Array;
  leafPos: Float32Array;
}

export interface TreeGeometry {
  gap: number; // vertical distance between levels
  drawLeaves: boolean;
  levels: LevelArrays[];
  // Per node row: where its vertices live, so colours can be updated in place.
  slot: { level: number; leaf: boolean; index: number }[];
}

export const levelGap = (levels: number) => HEIGHT / Math.max(levels - 1, 4);

export function buildLevels(t: TreeDump): TreeGeometry {
  const nLevels = t.levels;
  const gap = levelGap(nLevels);
  const cellCount = new Array<number>(nLevels).fill(0);
  const leafCount = new Array<number>(nLevels).fill(0);
  for (let i = 0; i < t.id.length; i++) (t.k[i] === 0 ? leafCount : cellCount)[t.level[i]]++;
  const drawLeaves = leafCount.reduce((a, b) => a + b, 0) <= MAX_DRAWN_LEAVES;

  const cellPos = cellCount.map((c) => new Float32Array(c * CELL_VERTS * 3));
  const leafPos = leafCount.map((c) => new Float32Array(c * 3));
  const cellAt = new Array<number>(nLevels).fill(0);
  const leafAt = new Array<number>(nLevels).fill(0);
  const slot: TreeGeometry["slot"] = [];
  for (let i = 0; i < t.id.length; i++) {
    const lvl = t.level[i];
    const yy = lvl * gap;
    if (t.k[i] === 0) {
      const j = leafAt[lvl]++;
      leafPos[lvl].set([t.x[i] - 0.5, yy, t.y[i] - 0.5], j * 3);
      slot.push({ level: lvl, leaf: true, index: j });
    } else {
      const j = cellAt[lvl]++;
      const s = 2 ** (t.k[i] - t.coord_bits);
      const x0 = t.x[i] - 0.5,
        z0 = t.y[i] - 0.5,
        x1 = x0 + s,
        z1 = z0 + s;
      cellPos[lvl].set(
        [x0, yy, z0, x1, yy, z0, x1, yy, z0, x1, yy, z1, x1, yy, z1, x0, yy, z1, x0, yy, z1, x0, yy, z0],
        j * 24,
      );
      slot.push({ level: lvl, leaf: false, index: j });
    }
  }
  return { gap, drawLeaves, levels: cellPos.map((c, i) => ({ cellPos: c, leafPos: leafPos[i] })), slot };
}

// Centre of a node's cell in scene coordinates.
export function nodePosition(t: TreeDump, row: number, gap: number): Vec3 {
  const side = 2 ** (t.k[row] - t.coord_bits);
  return [t.x[row] + side / 2 - 0.5, t.level[row] * gap, t.y[row] + side / 2 - 0.5];
}

// Nodes in the order the operation touches them. With a step selected, stop there.
export function opPath(
  t: TreeDump,
  nodeRow: Map<number, number>,
  ev: Events,
  op: OpInfo,
  step: number,
  gap: number,
): Vec3[] {
  const stop = step >= 0 ? op.first + step : op.first + op.count - 1;
  const pts: Vec3[] = [];
  let last = -1;
  for (let e = op.first; e <= stop; e++) {
    const row = nodeRow.get(ev.node[e]);
    if (row === undefined || ev.node[e] === last) continue;
    last = ev.node[e];
    pts.push(nodePosition(t, row, gap));
  }
  return pts;
}
