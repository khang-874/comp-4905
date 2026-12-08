import { describe, expect, it } from "vitest";
import type { OpResponse, SimResponse, TreeDump } from "@/api/client";
import { cellAt, fillGrid, jumpStats, lineGrid, queryLines, span, towerStats } from "./layoutView";

// Three towers of 32-byte nodes: A = cell (0, 0), 2 copies; B = cell (0.5, 0), 3 copies; C = cell (0.25, 0.5), 1 copy.
// `addrs` gives the address of each node in the order A0 A1 B0 B1 B2 C0.
function treeAt(addrs: number[]): TreeDump {
  return {
    tree_version: 1,
    variant: "tower32",
    levels: 3,
    node_bytes: 32,
    leaf_bytes: 8,
    coord_bits: 32,
    id: [1, 2, 3, 4, 5, 6],
    level: [0, 1, 0, 1, 2, 0],
    k: [32, 32, 31, 31, 31, 30],
    x: [0, 0, 0.5, 0.5, 0.5, 0.25],
    y: [0, 0, 0, 0, 0, 0.5],
    addr: addrs,
    size: [32, 32, 32, 32, 32, 32],
    parent: [-1, -1, 1, 2, 4, 3],
    down: [-1, 1, -1, 3, 4, -1],
  };
}

const together = treeAt([0, 32, 64, 96, 128, 160]); // towers laid out one after another
const scattered = treeAt([0, 256, 64, 320, 192, 128]); // copies far apart

describe("lineGrid", () => {
  it("puts nodes into the lines they overlap, in address order", () => {
    const g = lineGrid(together, 64);
    expect(g.lines).toEqual([0, 1, 2]);
    expect(Array.from(g.start)).toEqual([0, 2, 4, 6]);
    expect(Array.from(g.rows)).toEqual([0, 1, 2, 3, 4, 5]);
  });
  it("lists a node in both lines when it straddles a boundary", () => {
    const t = { ...treeAt([48, 32, 64, 96, 128, 160]), size: [32, 32, 32, 32, 32, 32] };
    const g = lineGrid(t, 64);
    expect(g.lines).toEqual([0, 1, 2]);
    expect(Array.from(g.rows.slice(g.start[0], g.start[1]))).toEqual([1, 0]);
    expect(Array.from(g.rows.slice(g.start[1], g.start[2]))).toEqual([0, 2, 3]);
  });
  it("numbers towers by cell, in address order, so neighbouring towers differ", () => {
    const g = lineGrid(together, 64);
    expect(Array.from(g.tower)).toEqual([0, 0, 1, 1, 1, 2]);
    expect(g.towers).toBe(3);
    const s = lineGrid(scattered, 64);
    expect(s.towers).toBe(3);
  });
  it("is empty without a tree", () => {
    const g = lineGrid(null, 64);
    expect(g.lines).toEqual([]);
    expect(towerStats(null, g).nodes).toBe(0);
  });
});

describe("towerStats", () => {
  it("measures runs of one tower's copies in address order", () => {
    const t = towerStats(together, lineGrid(together, 64));
    expect(t).toMatchObject({ nodes: 6, towers: 3, maxCopies: 3, runs: 3, longestRun: 3, meanRun: 2 });
    expect(t.meanCopies).toBe(2);
    expect(t.sharedLines).toBeCloseTo(4 / 6); // A0 A1 share line 0, B0 B1 share line 1; B2 is alone in line 2
  });
  it("finds no runs when the copies are scattered", () => {
    const t = towerStats(scattered, lineGrid(scattered, 64));
    expect(t.runs).toBe(6);
    expect(t.longestRun).toBe(1);
    expect(t.meanRun).toBe(1);
    expect(t.sharedLines).toBe(0);
  });
});

describe("queryLines", () => {
  const g = lineGrid(together, 64);
  const trace = {
    ops: [
      { type: "locate", point: [0, 0], first: 0, count: 5 },
      { type: "locate", point: [0, 0], first: 5, count: 1 },
    ],
    events: {
      addr: [128, 64, 70, 0, 9999, 32],
      size: [8, 8, 8, 8, 8, 8],
      access: [0, 0, 0, 0, 3, 0],
    },
  } as unknown as OpResponse;
  // L1 and L2; served 2 = memory. The free is 255.
  const sim = { served: [2, 1, 0, 2, 255, 0], memory: 2 } as unknown as SimResponse;

  it("lists the distinct lines in order of first touch with their first outcome", () => {
    const q = queryLines(g, trace, sim, trace.ops[0]);
    expect(q.visits.map((v) => [v.line, v.cell, v.served])).toEqual([
      [2, 2, 2],
      [1, 1, 1],
      [0, 0, 2],
    ]);
    expect(q.missed).toBe(3);
  });
  it("counts a line once, and a later hit does not change its outcome", () => {
    const q = queryLines(g, trace, sim, trace.ops[0]);
    expect(q.visits).toHaveLength(3); // the access at 70 is in line 1 again
    expect(queryLines(g, trace, sim, trace.ops[1]).missed).toBe(0);
  });
  it("visits both lines of an access that straddles a boundary", () => {
    const t = { ...trace, events: { ...trace.events, addr: [60], size: [8] } } as unknown as OpResponse;
    const q = queryLines(g, t, { served: [1], memory: 2 } as unknown as SimResponse, { ...trace.ops[0], count: 1 });
    expect(q.visits.map((v) => v.line)).toEqual([0, 1]);
  });
  it("is empty without a trace or a simulation", () => {
    expect(queryLines(g, null, null, undefined)).toEqual({ visits: [], missed: 0 });
  });
});

describe("span and cellAt", () => {
  it("gives a node's extent within its line", () => {
    const g = lineGrid(together, 64);
    expect(span(together, g, 0, 1)).toEqual([0.5, 1]);
    expect(span(together, g, 1, 2)).toEqual([0, 0.5]);
  });
  it("finds the cell under a pixel", () => {
    expect(cellAt(10, 4, 10, 0, 0, 25, 15)).toBe(6);
    expect(cellAt(10, 4, 10, 0, 0, 45, 5)).toBe(-1); // right of the grid
    expect(cellAt(10, 4, 10, 0, 0, 25, 25)).toBe(-1); // past the last cell (index 10)
    expect(cellAt(10, 4, 10, 5, 5, 0, 0)).toBe(0);
  });
});

describe("fillGrid", () => {
  it("gives few lines big cells that fill the panel", () => {
    const { W, scale } = fillGrid(178, 1894, 330);
    const R = Math.ceil(178 / W);
    expect(scale).toBeGreaterThan(50);
    expect(W * scale).toBeLessThanOrEqual(1894 + 1e-9);
    expect(R * scale).toBeLessThanOrEqual(330 + 1e-9);
    expect(Math.max((W * scale) / 1894, (R * scale) / 330)).toBeGreaterThan(0.95);
  });
  it("copes with an empty tree and an unmeasured panel", () => {
    expect(fillGrid(0, 100, 100).W).toBe(1);
    expect(fillGrid(10, 0, 0).W).toBe(1);
  });
});

describe("jumpStats", () => {
  const v = (line: number) => ({ line, cell: 0, event: 0, served: 1 });
  it("counts moves of more than one page (64 lines of 64 B)", () => {
    expect(jumpStats([v(10), v(11), v(80), v(81), v(500)], 64)).toEqual({ moves: 4, far: 2 });
  });
  it("counts a jump back as a jump, and nothing for fewer than two lines", () => {
    expect(jumpStats([v(500), v(0)], 64)).toEqual({ moves: 1, far: 1 });
    expect(jumpStats([v(3)], 64)).toEqual({ moves: 0, far: 0 });
    expect(jumpStats([], 64)).toEqual({ moves: 0, far: 0 });
  });
});
