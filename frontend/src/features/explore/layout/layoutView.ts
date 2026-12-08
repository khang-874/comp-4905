// The tower-layout view's computation: which nodes share a cache line, which nodes form a tower (the copies of one
// cell on the successive skip levels), how long the runs of a tower's copies are in memory, and which lines a
// query reads, in order, with the cache outcome of each.

import type { OpInfo, OpResponse, SimResponse, TreeDump } from "@/api/client";

export interface LineGrid {
  lineSize: number;
  lines: number[]; // numbers of the cache lines that hold part of the tree, ascending (gaps are skipped)
  index: Map<number, number>; // line number -> position in `lines`
  start: Uint32Array; // the nodes of line j are rows[start[j] .. start[j + 1]), in address order
  rows: Uint32Array; // rows of the tree dump
  tower: Uint32Array; // per tree row: tower number, assigned in address order of each tower's first node
  towers: number;
}

// Nodes of one cell on different skip levels share (x, y, k); that is a tower.
const cellKey = (t: TreeDump, row: number) => `${t.x[row]},${t.y[row]},${t.k[row]}`;

const firstLine = (t: TreeDump, row: number, B: number) => Math.floor(t.addr[row] / B);
const lastLine = (t: TreeDump, row: number, B: number) => Math.floor((t.addr[row] + Math.max(1, t.size[row]) - 1) / B);

export function lineGrid(t: TreeDump | null, lineSize: number): LineGrid {
  const n = t ? t.addr.length : 0;
  const order = Array.from({ length: n }, (_, i) => i);
  if (t) order.sort((a, b) => t.addr[a] - t.addr[b]);

  const set = new Set<number>();
  for (const row of order) for (let l = firstLine(t!, row, lineSize); l <= lastLine(t!, row, lineSize); l++) set.add(l);
  const lines = Array.from(set).sort((a, b) => a - b);
  const index = new Map<number, number>();
  lines.forEach((l, j) => index.set(l, j));

  const start = new Uint32Array(lines.length + 1);
  for (const row of order)
    for (let l = firstLine(t!, row, lineSize); l <= lastLine(t!, row, lineSize); l++) start[index.get(l)! + 1]++;
  for (let j = 0; j < lines.length; j++) start[j + 1] += start[j];
  const fill = start.slice(0, lines.length);
  const rows = new Uint32Array(start[lines.length]);
  for (const row of order)
    for (let l = firstLine(t!, row, lineSize); l <= lastLine(t!, row, lineSize); l++) rows[fill[index.get(l)!]++] = row;

  const tower = new Uint32Array(n);
  const ids = new Map<string, number>();
  for (const row of order) {
    const key = cellKey(t!, row);
    let id = ids.get(key);
    if (id === undefined) ids.set(key, (id = ids.size));
    tower[row] = id;
  }
  return { lineSize, lines, index, start, rows, tower, towers: ids.size };
}

export interface TowerStats {
  nodes: number;
  towers: number;
  meanCopies: number; // nodes per tower
  maxCopies: number;
  runs: number; // maximal runs of address-adjacent nodes of one tower
  meanRun: number; // nodes per run: how much of a tower sits together
  longestRun: number;
  sharedLines: number; // fraction of nodes that share their line with another node of the same tower
}

// How well the copies of a cell sit together. A run is a maximal sequence of nodes that are neighbours in address
// order and belong to one tower; in a tower layout a tower is one run, in a scattered layout every run has length 1.
export function towerStats(t: TreeDump | null, g: LineGrid): TowerStats {
  const nodes = t ? t.addr.length : 0;
  const copies = new Uint32Array(g.towers);
  for (let r = 0; r < nodes; r++) copies[g.tower[r]]++;
  let maxCopies = 0;
  for (const c of copies) maxCopies = Math.max(maxCopies, c);

  // Walk the nodes in address order.
  const order = Array.from({ length: nodes }, (_, i) => i);
  if (t) order.sort((a, b) => t.addr[a] - t.addr[b]);
  let runs = 0;
  let run = 0;
  let longestRun = 0;
  let prev = -1;
  for (const r of order) {
    if (prev >= 0 && g.tower[r] === g.tower[prev]) run++;
    else {
      runs++;
      run = 1;
    }
    longestRun = Math.max(longestRun, run);
    prev = r;
  }

  let shared = 0;
  for (let j = 0; j < g.lines.length; j++) {
    const seen = new Map<number, number>();
    for (let i = g.start[j]; i < g.start[j + 1]; i++)
      seen.set(g.tower[g.rows[i]], (seen.get(g.tower[g.rows[i]]) ?? 0) + 1);
    for (const c of seen.values()) if (c > 1) shared += c;
  }
  return {
    nodes,
    towers: g.towers,
    meanCopies: g.towers ? nodes / g.towers : 0,
    maxCopies,
    runs,
    meanRun: runs ? nodes / runs : 0,
    longestRun,
    sharedLines: nodes ? Math.min(1, shared / nodes) : 0,
  };
}

// One line a query reads. `cell` is the line's position in the grid (-1 when no node is there any more).
export interface LineVisit {
  line: number;
  cell: number;
  event: number; // absolute index of the first event that touched the line
  served: number; // first cache level that held it; sim.memory = none did
}

export interface QueryLines {
  visits: LineVisit[]; // distinct lines, in order of first touch
  missed: number; // of those, lines whose first touch missed the first cache level
}

// How far a query jumps: of the moves from one line it reads to the next, how many land more than one 4 KiB page away
// (a new page is also a new TLB entry and, usually, a new DRAM row, so such a jump costs more than a miss alone).
export interface JumpStats {
  moves: number;
  far: number;
}

export function jumpStats(visits: LineVisit[], lineSize: number): JumpStats {
  const pageLines = Math.max(1, Math.floor(4096 / lineSize));
  let far = 0;
  for (let i = 1; i < visits.length; i++) if (Math.abs(visits[i].line - visits[i - 1].line) > pageLines) far++;
  return { moves: Math.max(0, visits.length - 1), far };
}

// The distinct lines the operation touches, in order, each with the outcome of its first touch under the simulated
// model. An access that straddles a line boundary visits both lines. Frees are not accesses and are skipped.
export function queryLines(
  g: LineGrid,
  trace: OpResponse | null,
  sim: SimResponse | null,
  op: OpInfo | undefined,
): QueryLines {
  const visits: LineVisit[] = [];
  let missed = 0;
  if (trace && sim && op) {
    const seen = new Set<number>();
    for (let e = op.first; e < op.first + op.count; e++) {
      if (sim.served[e] === 255) continue;
      const a = trace.events.addr[e];
      const size = Math.max(1, trace.events.size[e]);
      for (let l = Math.floor(a / g.lineSize); l <= Math.floor((a + size - 1) / g.lineSize); l++) {
        if (seen.has(l)) continue;
        seen.add(l);
        visits.push({ line: l, cell: g.index.get(l) ?? -1, event: e, served: sim.served[e] });
        if (sim.served[e] > 0) missed++;
      }
    }
  }
  return { visits, missed };
}

// Where one node sits within its line, as fractions of the line (clipped to it).
export function span(t: TreeDump, g: LineGrid, line: number, row: number): [number, number] {
  const from = line * g.lineSize;
  return [
    Math.max(0, t.addr[row] - from) / g.lineSize,
    Math.min(g.lineSize, t.addr[row] + t.size[row] - from) / g.lineSize,
  ];
}

// The grid cell under pixel (x, y), or -1. Cells are `scale` px squares, W per row, in address order.
export function cellAt(n: number, W: number, scale: number, panX: number, panY: number, x: number, y: number): number {
  const cx = Math.floor((x + panX) / scale);
  const cy = Math.floor((y + panY) / scale);
  if (cx < 0 || cy < 0 || cx >= W) return -1;
  const j = cy * W + cx;
  return j < n ? j : -1;
}

// The grid width, in lines, and the cell size, in px, at which n lines fill a w x h panel as much as possible: the
// widest cell that still fits, over every width. A few lines get big cells instead of a small block in a large panel.
export function fillGrid(n: number, w: number, h: number): { W: number; scale: number } {
  if (n <= 0 || !(w > 0) || !(h > 0)) return { W: 1, scale: 1 };
  let best = { W: 1, scale: 0 };
  for (let W = 1; W <= n; W++) {
    const scale = Math.min(w / W, h / Math.ceil(n / W));
    if (scale > best.scale) best = { W, scale };
  }
  return best;
}
