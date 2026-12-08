// Pure helpers for the flat, one-level-at-a-time structure view: the order the
// build is replayed in, parent/child links, hit testing and the operation's
// nodes on one level. No React and no drawing here, so it can be unit tested.

import type { Events, OpInfo, TreeColumns } from "@/api/client";

export interface Rect {
  x: number;
  y: number;
  size: number;
}

// Cell of a node in unit space ([0, 1) on both axes). A leaf is a point, so its size is 0.
export function cellRect(t: TreeColumns, row: number): Rect {
  return { x: t.x[row], y: t.y[row], size: t.k[row] === 0 ? 0 : 2 ** (t.k[row] - t.coord_bits) };
}

// The build, replayed: skip levels from the sparsest (top) down to level 0.
// Inside a level, big cells come before the cells they contain.
export interface Replay {
  order: number[]; // node rows in replay order
  start: number[]; // per skip level: index in `order` of its first node
  size: number[]; // per skip level: node count
  rank: Int32Array; // per node row: index in `order`
}

export function buildReplay(t: TreeColumns): Replay {
  const byLevel: number[][] = Array.from({ length: t.levels }, () => []);
  for (let i = 0; i < t.id.length; i++) byLevel[t.level[i]].push(i);
  const order: number[] = [];
  const start = new Array<number>(t.levels).fill(0);
  const size = byLevel.map((r) => r.length);
  for (let l = t.levels - 1; l >= 0; l--) {
    start[l] = order.length;
    byLevel[l].sort((a, b) => t.k[b] - t.k[a] || t.y[a] - t.y[b] || t.x[a] - t.x[b]);
    for (const r of byLevel[l]) order.push(r);
  }
  const rank = new Int32Array(t.id.length);
  order.forEach((row, i) => (rank[row] = i));
  return { order, start, size, rank };
}

// How many internal nodes (cells) and how many points (leaves) skip level `level` holds.
export function levelCounts(t: Pick<TreeColumns, "k" | "level">, level: number): { cells: number; points: number } {
  let cells = 0;
  let points = 0;
  for (let i = 0; i < t.k.length; i++) if (t.level[i] === level) t.k[i] > 0 ? cells++ : points++;
  return { cells, points };
}

// How many nodes of `level` exist after `step` replay steps.
export const drawnCount = (r: Replay, level: number, step: number) =>
  Math.min(r.size[level], Math.max(0, step - r.start[level]));

// The level being built at `step` (the last one once the replay is done).
export function levelAtStep(r: Replay, step: number): number {
  for (let l = r.size.length - 1; l >= 0; l--) if (step <= r.start[l] + r.size[l]) return l;
  return 0;
}

// Children of every node, from the parent column, in reading order.
export function buildChildren(t: TreeColumns, nodeRow: Map<number, number>): Map<number, number[]> {
  const kids = new Map<number, number[]>();
  for (let i = 0; i < t.id.length; i++) {
    const p = nodeRow.get(t.parent[i]);
    if (p === undefined) continue;
    const list = kids.get(p);
    if (list) list.push(i);
    else kids.set(p, [i]);
  }
  for (const list of kids.values()) list.sort((a, b) => t.y[a] - t.y[b] || t.x[a] - t.x[b]);
  return kids;
}

// The same cell one skip level lower, or undefined.
export const downRow = (t: TreeColumns, nodeRow: Map<number, number>, row: number) => nodeRow.get(t.down[row]);

// The node, then its parent, and so on up to the root of its level.
export function ancestors(t: TreeColumns, nodeRow: Map<number, number>, row: number): number[] {
  const out: number[] = [];
  for (let r: number | undefined = nodeRow.get(t.parent[row]); r !== undefined; r = nodeRow.get(t.parent[r]))
    out.push(r);
  return out;
}

export interface TreeRow {
  row: number;
  depth: number;
  hasKids: boolean;
}

// The visible lines of the collapsible tree: expanded nodes show their children.
// `exists` hides nodes the replay has not built yet.
export function flattenTree(
  roots: number[],
  kids: Map<number, number[]>,
  expanded: Set<number>,
  exists: (row: number) => boolean,
): TreeRow[] {
  const out: TreeRow[] = [];
  const walk = (row: number, depth: number) => {
    const ch = (kids.get(row) ?? []).filter(exists);
    out.push({ row, depth, hasKids: ch.length > 0 });
    if (expanded.has(row)) for (const c of ch) walk(c, depth + 1);
  };
  for (const r of roots.filter(exists)) walk(r, 0);
  return out;
}

// The node under a point (unit space) among the first `count` replayed nodes of
// a level: a leaf within `radius`, else the smallest cell containing the point.
export function hitNode(t: TreeColumns, rows: number[], count: number, px: number, py: number, radius: number): number {
  let best = -1;
  let bestSize = Infinity;
  for (let i = 0; i < count; i++) {
    const row = rows[i];
    const c = cellRect(t, row);
    if (c.size === 0) {
      if (Math.hypot(c.x - px, c.y - py) <= radius) return row;
    } else if (px >= c.x && px < c.x + c.size && py >= c.y && py < c.y + c.size && c.size < bestSize) {
      best = row;
      bestSize = c.size;
    }
  }
  return best;
}

// Nodes of `level` the operation touches, in visit order. With a step selected, stop there.
export function opNodesOnLevel(
  t: TreeColumns,
  nodeRow: Map<number, number>,
  ev: Events,
  op: OpInfo,
  step: number,
  level: number,
): number[] {
  const stop = step >= 0 ? op.first + step : op.first + op.count - 1;
  const out: number[] = [];
  let last = -1;
  for (let e = op.first; e <= stop; e++) {
    const row = nodeRow.get(ev.node[e]);
    if (row === undefined || row === last || t.level[row] !== level) continue;
    last = row;
    out.push(row);
  }
  return out;
}
