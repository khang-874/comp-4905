import { describe, expect, it } from "vitest";
import type { OpResponse, SimResponse, TreeDump } from "@/api/client";
import { PAD, makeScale, rankBlocks } from "./addressTime";
import {
  MAX_SCALE,
  MIN_CELL,
  blockCounts,
  blockLayout,
  blocksInOp,
  clampPan,
  fitScale,
  mergeTileFlags,
  mergeTiles,
  rowWidth,
  tileAt,
  tileGeometry,
  tileSize,
} from "./memoryMap";
import { CELL_VERTS, buildLevels, nodePosition, opPath } from "./structure3d/geometry";

// Root cell (id 1) with a leaf (id 2) on level 0, and the same root (id 3) on level 1.
const tree: TreeDump = {
  tree_version: 1,
  variant: "baseline",
  levels: 2,
  node_bytes: 64,
  leaf_bytes: 64,
  coord_bits: 32,
  id: [1, 2, 3],
  level: [0, 0, 1],
  k: [32, 0, 32],
  x: [0, 0.25, 0],
  y: [0, 0.75, 0],
  addr: [0, 96, 4096],
  size: [64, 64, 64],
  parent: [-1, 1, -1],
  down: [-1, -1, 1],
};
const nodeRow = new Map([
  [1, 0],
  [2, 1],
  [3, 2],
]);

const trace = {
  ops: [
    { type: "locate", point: [0.25, 0.75], first: 0, count: 3 },
    { type: "locate", point: [0.5, 0.5], first: 3, count: 2 },
  ],
  events: {
    addr: [4096, 0, 96, 4096, 9000],
    node: [3, 1, 2, 3, 99],
    op: [0, 0, 0, 1, 1],
    size: [8, 8, 8, 8, 8],
    level: [1, 0, 0, 1, 0],
    access: [0, 0, 0, 0, 3],
  },
} as unknown as OpResponse;
const sim = { served: [1, 1, 0, 0, 255], memory: 1, levels: [{ name: "L1", block: 64 }] } as unknown as SimResponse;

describe("addressTime", () => {
  it("ranks blocks in address order, without gaps", () => {
    const r = rankBlocks([4096, 0, 96, 100, 4096], 64);
    expect(Array.from(r.rank)).toEqual([2, 0, 1, 1, 2]);
    expect(r.ranks).toBe(3);
    expect(rankBlocks([], 64).ranks).toBe(1);
  });
  it("scale maps events to pixels and back", () => {
    const r = rankBlocks([0, 64, 128, 192], 64);
    const s = makeScale(PAD.l + PAD.r + 400, PAD.t + PAD.b + 400, 4, r);
    expect(s.xOf(0)).toBe(PAD.l + 50);
    expect(s.yOf(0)).toBeGreaterThan(s.yOf(3)); // higher addresses are drawn higher up
    expect(s.eventAt(s.xOf(2))).toBe(2);
    expect(s.nearest(s.xOf(2) + 3, s.yOf(2) - 3)).toBe(2);
    expect(s.nearest(s.xOf(2), s.yOf(2) + 60)).toBe(-1);
  });
});

describe("memoryMap", () => {
  const layout = blockLayout(tree, 64);
  it("lists every block a node overlaps", () => {
    // The leaf at 96 straddles blocks 1 and 2.
    expect(layout.blocks).toEqual([0, 1, 2, 64]);
    expect(Array.from(layout.nodesIn)).toEqual([1, 1, 1, 1]);
    expect(Array.from(layout.levelMask)).toEqual([1, 1, 1, 2]);
    expect(blockLayout(null, 64).blocks).toEqual([]);
  });
  it("counts accesses and misses, skipping frees and freed nodes", () => {
    const c = blockCounts(layout, trace, sim);
    expect(Array.from(c.accesses)).toEqual([1, 1, 0, 2]);
    expect(Array.from(c.misses)).toEqual([1, 0, 0, 1]);
    expect(c.maxMiss).toBe(1);
    expect(blockCounts(layout, null, null).maxMiss).toBe(1);
  });
  it("marks the blocks of one operation", () => {
    expect(Array.from(blocksInOp(layout, trace, sim, trace.ops[0]))).toEqual([1, 1, 0, 1]);
    expect(Array.from(blocksInOp(layout, trace, sim, trace.ops[1]))).toEqual([0, 0, 0, 1]);
  });
  it("chooses a row width that matches the panel and is a power of two", () => {
    expect(rowWidth(100000, 2)).toBe(512); // sqrt(200000) = 447
    expect(rowWidth(0, 2)).toBe(1);
    expect(rowWidth(1, 2)).toBe(2);
    expect(rowWidth(100000, 2)).toBe(rowWidth(100000, 2.2)); // small resizes do not change it
  });
  it("merges squares of blocks only when their cells would be too small", () => {
    expect(tileSize(MAX_SCALE)).toBe(1);
    expect(tileSize(MIN_CELL)).toBe(1);
    expect(tileSize(3)).toBe(1); // cells only grow from one pixel per block up
    expect(tileSize(0.7)).toBe(2);
    expect(tileSize(0.3)).toBe(4);
    for (const s of [0.05, 0.3, 0.7, 0.99]) {
      const cell = s * tileSize(s);
      expect(cell).toBeGreaterThanOrEqual(MIN_CELL);
      expect(cell).toBeLessThan(2 * MIN_CELL);
    }
    expect(tileGeometry(100, 10, 0.3)).toEqual({ t: 4, cell: expect.closeTo(1.2), cw: 3, ch: 3 });
  });
  it("fits the whole grid when zoomed out, and never beyond MAX_SCALE", () => {
    expect(fitScale(512, 196, 800, 400)).toBeCloseTo(800 / 512);
    expect(fitScale(2, 2, 800, 400)).toBe(MAX_SCALE);
    expect(fitScale(512, 196, 0, 0)).toBe(MAX_SCALE);
  });
  it("centres content smaller than the view and keeps larger content in view", () => {
    expect(clampPan(100, 200, 300)).toBe(-50);
    expect(clampPan(-5, 500, 300)).toBe(0);
    expect(clampPan(900, 500, 300)).toBe(200);
    expect(clampPan(120, 500, 300)).toBe(120);
  });
  it("finds the tile under a pixel", () => {
    const g = tileGeometry(25, 10, 10); // 10 per row, 3 rows, 10 px cells
    expect(tileAt(g, 0, 0, 15, 5)).toBe(1);
    expect(tileAt(g, 0, 0, 5, 25)).toBe(20);
    expect(tileAt(g, 0, 0, 105, 5)).toBe(-1); // right of the grid
    expect(tileAt(g, 0, 0, -1, 5)).toBe(-1);
    expect(tileAt(g, 20, 10, 5, 5)).toBe(1 * 10 + 2); // panned by (20, 10)
  });
  it("merges tiles by summing, so one hot block stays visible", () => {
    const c = blockCounts(layout, trace, sim); // accesses [1, 1, 0, 2], misses [1, 0, 0, 1]
    const one = mergeTiles(c, 2, 1);
    expect(Array.from(one.accesses)).toEqual([1, 1, 0, 2]);
    const m = mergeTiles(c, 4, 2); // one row of 4 blocks -> two tiles
    expect(Array.from(m.accesses)).toEqual([2, 2]);
    expect(Array.from(m.misses)).toEqual([1, 1]);
    expect(Array.from(m.touched)).toEqual([2, 1]);
    expect(m.maxMiss).toBe(1);
    // W = 3: row 0 holds blocks 0-2, row 1 holds block 3 -> a 2 x 1 tiling with 2-block-wide tiles
    const p = mergeTiles(c, 3, 2);
    expect(Array.from(p.accesses)).toEqual([4, 0]);
    expect(Array.from(p.misses)).toEqual([2, 0]);
    expect(Array.from(p.touched)).toEqual([3, 0]);
    expect(Array.from(p.blocks)).toEqual([3, 1]);
    expect(Array.from(mergeTileFlags(Uint8Array.of(0, 0, 1, 0), 3, 2))).toEqual([0, 1]);
  });
});

describe("geometry", () => {
  const g = buildLevels(tree);
  it("builds one vertex set per skip level", () => {
    expect(g.levels.length).toBe(2);
    expect(g.levels[0].cellPos.length).toBe(CELL_VERTS * 3);
    expect(g.levels[0].leafPos.length).toBe(3);
    expect(g.levels[1].leafPos.length).toBe(0);
    expect(g.drawLeaves).toBe(true);
    expect(g.slot).toEqual([
      { level: 0, leaf: false, index: 0 },
      { level: 0, leaf: true, index: 0 },
      { level: 1, leaf: false, index: 0 },
    ]);
  });
  it("centres the unit square on the origin and stacks levels", () => {
    expect(Array.from(g.levels[0].leafPos)).toEqual([-0.25, 0, 0.25]);
    expect(Array.from(g.levels[1].cellPos.slice(0, 6))).toEqual([-0.5, g.gap, -0.5, 0.5, g.gap, -0.5].map(Math.fround));
    expect(nodePosition(tree, 2, g.gap)).toEqual([0, g.gap, 0]);
  });
  it("paths visit nodes in order, stop at the step, skip freed nodes", () => {
    expect(opPath(tree, nodeRow, trace.events, trace.ops[0], -1, g.gap).length).toBe(3);
    expect(opPath(tree, nodeRow, trace.events, trace.ops[0], 1, g.gap).length).toBe(2);
    expect(opPath(tree, nodeRow, trace.events, trace.ops[1], -1, g.gap)).toEqual([[0, g.gap, 0]]);
  });
});
