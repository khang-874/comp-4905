// Geometry of the 3D tree view, from the node columns of POST /api/tree3. Scene coordinates are the tree's unit cube
// moved so that its centre is the origin. Pure functions, tested in geometry.test.ts.

import type { Tree3Dump } from "@/api/client";

export type Vec3 = [number, number, number];

/** A cell: its lowest corner and side, in the unit cube. */
export interface Cell {
  min: Vec3;
  side: number;
}

/** Row of the dump for each node id. */
export function rowById(d: Pick<Tree3Dump, "id">): Map<number, number> {
  return new Map(d.id.map((id, row) => [id, row]));
}

/** The cell of row `i`: side 2^k on the 2^coord_bits grid, as a fraction of the domain. A leaf (k = 0) is a point. */
export function cellOf(d: Pick<Tree3Dump, "x" | "y" | "z" | "k" | "coord_bits">, i: number): Cell {
  return { min: [d.x[i], d.y[i], d.z[i]], side: Math.pow(2, d.k[i] - d.coord_bits) };
}

/** Rows of the internal nodes (k > 0) on one skip level. A cell with copies on several levels is listed once per level. */
export function internalRows(d: Pick<Tree3Dump, "k" | "level">, level: number): number[] {
  const rows: number[] = [];
  for (let i = 0; i < d.k.length; i++) if (d.k[i] > 0 && d.level[i] === level) rows.push(i);
  return rows;
}

/** Rows of the points (the leaves) of one skip level; level 0 holds every stored point, each level above a sample. */
export function pointRows(d: Pick<Tree3Dump, "k" | "level">, level = 0): number[] {
  const rows: number[] = [];
  for (let i = 0; i < d.k.length; i++) if (d.k[i] === 0 && d.level[i] === level) rows.push(i);
  return rows;
}

/** How many internal nodes (cells) and how many points (leaves) skip level `level` holds. */
export function levelCounts(d: Pick<Tree3Dump, "k" | "level">, level: number): { cells: number; points: number } {
  let cells = 0;
  let points = 0;
  for (let i = 0; i < d.k.length; i++) if (d.level[i] === level) d.k[i] > 0 ? cells++ : points++;
  return { cells, points };
}

/** The scene position of a point of the unit cube. */
export const toScene = (p: Vec3): Vec3 => [p[0] - 0.5, p[1] - 0.5, p[2] - 0.5];

/** Positions of the given points (x, y, z per point) in scene coordinates. */
export function pointPositions(d: Pick<Tree3Dump, "x" | "y" | "z">, rows: number[]): Float32Array {
  const out = new Float32Array(rows.length * 3);
  rows.forEach((r, j) => out.set(toScene([d.x[r], d.y[r], d.z[r]]), j * 3));
  return out;
}

// The 12 edges of a box, as pairs of corner numbers (bit 0 = x, bit 1 = y, bit 2 = z).
const EDGES: [number, number][] = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7], // along x
  [0, 2],
  [1, 3],
  [4, 6],
  [5, 7], // along y
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7], // along z
];

/** Line segments (two vertices of three floats per edge, 12 edges per box) of boxes given as cells, scene coordinates. */
export function boxEdges(cells: Cell[]): Float32Array {
  const out = new Float32Array(cells.length * EDGES.length * 6);
  let o = 0;
  for (const { min, side } of cells) {
    const corner = (c: number): Vec3 =>
      toScene([min[0] + (c & 1 ? side : 0), min[1] + (c & 2 ? side : 0), min[2] + (c & 4 ? side : 0)]);
    for (const [a, b] of EDGES) {
      out.set(corner(a), o);
      out.set(corner(b), o + 3);
      o += 6;
    }
  }
  return out;
}

// The 6 faces of a box as 12 triangles, by corner number (bit 0 = x, bit 1 = y, bit 2 = z).
const TRIANGLES = [
  0, 1, 3, 0, 3, 2, 4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 3, 7, 1, 7, 5,
];

/** Triangles (three vertices of three floats each, 12 per box) that fill boxes given as cells, scene coordinates. */
export function boxFaces(cells: Cell[]): Float32Array {
  const out = new Float32Array(cells.length * TRIANGLES.length * 3);
  let o = 0;
  for (const { min, side } of cells) {
    for (const c of TRIANGLES) {
      out.set(toScene([min[0] + (c & 1 ? side : 0), min[1] + (c & 2 ? side : 0), min[2] + (c & 4 ? side : 0)]), o);
      o += 3;
    }
  }
  return out;
}

/** The cells of the rows a query touched, given as node ids; ids not in the dump are skipped. With `level`, only the
 * nodes of that skip level. */
export function touchedCells(d: Tree3Dump, level?: number): { internal: Cell[]; leaves: Vec3[] } {
  const rows = rowById(d);
  const internal: Cell[] = [];
  const leaves: Vec3[] = [];
  for (const id of d.query.touched) {
    const r = rows.get(id);
    if (r === undefined || (level !== undefined && d.level[r] !== level)) continue;
    if (d.k[r] > 0) internal.push(cellOf(d, r));
    else leaves.push([d.x[r], d.y[r], d.z[r]]);
  }
  return { internal, leaves };
}

/** What a node looks like in the scene: its cell (an internal node) or its point (a leaf). */
export function shapeOf(
  d: Pick<Tree3Dump, "x" | "y" | "z" | "k" | "coord_bits">,
  row: number,
): { cell?: Cell; point?: Vec3 } {
  if (row < 0 || row >= d.k.length) return {};
  return d.k[row] > 0 ? { cell: cellOf(d, row) } : { point: [d.x[row], d.y[row], d.z[row]] };
}

/** Node ids to rows, for the ids a query touched that the dump holds (the query path, as rows). */
export function touchedRows(d: Tree3Dump): number[] {
  const rows = rowById(d);
  const out: number[] = [];
  for (const id of d.query.touched) {
    const r = rows.get(id);
    if (r !== undefined) out.push(r);
  }
  return out;
}
