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

// Largest cell that fits `n` cells in w x h without scrolling, between 2 and 14 px.
export function gridFit(w: number, h: number, n: number): { cell: number; cols: number; rows: number } {
  let cell = Math.max(2, Math.min(14, Math.floor(Math.sqrt((w * h) / n))));
  let cols = Math.max(1, Math.floor(w / cell));
  let rows = Math.ceil(n / cols);
  while (cell > 2 && rows * cell > h) {
    cell--;
    cols = Math.max(1, Math.floor(w / cell));
    rows = Math.ceil(n / cols);
  }
  return { cell, cols, rows };
}
