// Block binning for the memory map: which cache blocks hold the tree, and
// what the trace did to each of them.

import type { OpInfo, OpResponse, SimResponse, TreeDump } from "@/api/client";

export interface BlockLayout {
  blockSize: number;
  blocks: number[]; // block numbers, ascending
  index: Map<number, number>;
  nodesIn: Uint32Array;
  levelMask: Uint32Array; // bit i = block holds a node of skip level i
}

export function blockLayout(t: TreeDump | null, blockSize: number): BlockLayout {
  const set = new Set<number>();
  const span = (i: number) => [
    Math.floor(t!.addr[i] / blockSize),
    Math.floor((t!.addr[i] + t!.node_bytes - 1) / blockSize),
  ];
  if (t)
    for (let i = 0; i < t.addr.length; i++) {
      const [a, b] = span(i);
      for (let x = a; x <= b; x++) set.add(x);
    }
  const blocks = Array.from(set).sort((a, b) => a - b);
  const index = new Map<number, number>();
  blocks.forEach((b, i) => index.set(b, i));
  const nodesIn = new Uint32Array(blocks.length);
  const levelMask = new Uint32Array(blocks.length);
  if (t)
    for (let i = 0; i < t.addr.length; i++) {
      const [a, b] = span(i);
      for (let x = a; x <= b; x++) {
        const j = index.get(x)!;
        nodesIn[j]++;
        levelMask[j] |= 1 << t.level[i];
      }
    }
  return { blockSize, blocks, index, nodesIn, levelMask };
}

export interface BlockCounts {
  accesses: Uint32Array;
  misses: Uint32Array;
  maxMiss: number; // at least 1
}

export function blockCounts(l: BlockLayout, trace: OpResponse | null, sim: SimResponse | null): BlockCounts {
  const accesses = new Uint32Array(l.blocks.length);
  const misses = new Uint32Array(l.blocks.length);
  let maxMiss = 1;
  if (trace && sim)
    for (let e = 0; e < trace.events.addr.length; e++) {
      if (sim.served[e] === 255) continue;
      const j = l.index.get(Math.floor(trace.events.addr[e] / l.blockSize));
      if (j === undefined) continue; // node freed since
      accesses[j]++;
      if (sim.served[e] > 0) maxMiss = Math.max(maxMiss, ++misses[j]);
    }
  return { accesses, misses, maxMiss };
}

// 1 for every block the operation accessed.
export function blocksInOp(
  l: BlockLayout,
  trace: OpResponse | null,
  sim: SimResponse | null,
  op: OpInfo | undefined,
): Uint8Array {
  const inOp = new Uint8Array(l.blocks.length);
  if (trace && sim && op)
    for (let e = op.first; e < op.first + op.count; e++) {
      if (sim.served[e] === 255) continue;
      const j = l.index.get(Math.floor(trace.events.addr[e] / l.blockSize));
      if (j !== undefined) inOp[j] = 1;
    }
  return inOp;
}

// The map is a fixed grid: block j (counting only blocks that hold the tree, in address order) sits at column
// j mod W and row j div W. W is chosen once for a tree and does not change while zooming, so zooming only scales
// the picture and nothing moves relative to anything else.
// Below one pixel per block, squares of blocks share a cell, so the cell stays between MIN_CELL and 2 * MIN_CELL
// pixels. That is small enough to read as texture, so the cell size jumping back when a tile splits goes unnoticed;
// from one pixel per block up, cells only grow as you zoom in.
export const MIN_CELL = 1; // px
export const MAX_SCALE = 32; // px per block when fully zoomed in

// A power of two near sqrt(n * aspect), so the grid is about as wide as the panel (aspect = width / height).
export function rowWidth(n: number, aspect: number): number {
  if (n <= 0 || !(aspect > 0)) return 1;
  return 2 ** Math.max(0, Math.round(Math.log2(Math.sqrt(n * aspect))));
}

// Side, in blocks, of the square tile that shares one cell: 1 once a block is MIN_CELL pixels or more, otherwise a
// power of two.
export function tileSize(scale: number): number {
  return scale >= MIN_CELL ? 1 : 2 ** Math.ceil(Math.log2(MIN_CELL / scale));
}

export interface TileGeometry {
  t: number; // tile side in blocks
  cell: number; // px
  cw: number; // tiles per row
  ch: number; // tile rows
}

export function tileGeometry(n: number, W: number, scale: number): TileGeometry {
  const t = tileSize(scale);
  return { t, cell: scale * t, cw: Math.ceil(W / t), ch: Math.ceil(Math.ceil(n / W) / t) };
}

// The largest scale (at most MAX_SCALE) at which the whole W x R grid fits the viewport.
export function fitScale(W: number, R: number, width: number, height: number): number {
  if (!width || !height || !R) return MAX_SCALE;
  return Math.min(MAX_SCALE, width / W, height / R);
}

// Pan offset in px along one axis. Content smaller than the view is centred; otherwise it cannot leave the view.
export function clampPan(pan: number, content: number, view: number): number {
  if (content <= view) return -(view - content) / 2;
  return Math.min(Math.max(0, pan), content - view);
}

// The tile under pixel (x, y) of the viewport, or -1 outside the grid.
export function tileAt(g: TileGeometry, panX: number, panY: number, x: number, y: number): number {
  const cx = Math.floor((x + panX) / g.cell);
  const cy = Math.floor((y + panY) / g.cell);
  return cx < 0 || cy < 0 || cx >= g.cw || cy >= g.ch ? -1 : cy * g.cw + cx;
}

export interface MergedTiles {
  cw: number;
  accesses: Uint32Array; // summed over the tile's blocks
  misses: Uint32Array; // summed too: a sum shows where the cost is, an average would hide one hot block
  touched: Uint32Array; // how many of the tile's blocks were accessed at all
  blocks: Uint32Array; // how many blocks the tile holds (the edges hold fewer, or none)
  maxMiss: number; // at least 1
}

// Merges each t x t square of the W-wide grid into one tile.
export function mergeTiles(c: BlockCounts, W: number, t: number): MergedTiles {
  const n = c.accesses.length;
  const cw = Math.ceil(W / t);
  const size = cw * Math.ceil(Math.ceil(n / W) / t);
  const accesses = new Uint32Array(size);
  const misses = new Uint32Array(size);
  const touched = new Uint32Array(size);
  const blocks = new Uint32Array(size);
  let maxMiss = 1;
  for (let j = 0; j < n; j++) {
    const i = Math.floor(Math.floor(j / W) / t) * cw + Math.floor((j % W) / t);
    accesses[i] += c.accesses[j];
    misses[i] += c.misses[j];
    if (c.accesses[j]) touched[i]++;
    blocks[i]++;
    maxMiss = Math.max(maxMiss, misses[i]);
  }
  return { cw, accesses, misses, touched, blocks, maxMiss };
}

// 1 for every tile that contains a flagged block.
export function mergeTileFlags(flags: Uint8Array, W: number, t: number): Uint8Array {
  const cw = Math.ceil(W / t);
  const out = new Uint8Array(cw * Math.ceil(Math.ceil(flags.length / W) / t));
  for (let j = 0; j < flags.length; j++)
    if (flags[j]) out[Math.floor(Math.floor(j / W) / t) * cw + Math.floor((j % W) / t)] = 1;
  return out;
}
