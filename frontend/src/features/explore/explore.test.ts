import { describe, expect, it } from "vitest";
import type { OpResponse, SimResponse, TreeDump } from "@/api/client";
import { PAD, makeScale, rankBlocks } from "./addressTime";
import { blockCounts, blockLayout, blocksInOp, gridFit } from "./memoryMap";
import { CELL_VERTS, buildLevels, nodePosition, opPath } from "./structure3d/geometry";

// Root cell (id 1) with a leaf (id 2) on level 0, and the same root (id 3) on level 1.
const tree: TreeDump = {
  tree_version: 1,
  levels: 2,
  node_bytes: 64,
  coord_bits: 32,
  id: [1, 2, 3],
  level: [0, 0, 1],
  k: [32, 0, 32],
  x: [0, 0.25, 0],
  y: [0, 0.75, 0],
  addr: [0, 96, 4096],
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
  it("fits the grid without scrolling when it can", () => {
    expect(gridFit(100, 100, 4)).toEqual({ cell: 14, cols: 7, rows: 1 });
    const g = gridFit(300, 200, 5000);
    expect(g.rows * g.cell).toBeLessThanOrEqual(200);
    expect(g.cols * g.rows).toBeGreaterThanOrEqual(5000);
    expect(gridFit(10, 10, 100000).cell).toBe(2);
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
