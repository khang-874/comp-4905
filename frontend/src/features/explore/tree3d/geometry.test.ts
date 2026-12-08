import { describe, expect, it } from "vitest";
import type { Tree3Dump } from "@/api/client";
import {
  boxEdges,
  boxFaces,
  cellOf,
  internalRows,
  levelCounts,
  pointPositions,
  pointRows,
  rowById,
  shapeOf,
  toScene,
  touchedCells,
  touchedRows,
} from "./geometry";

// A root (the whole cube), one cell of side 1/2 at (0.5, 0, 0.5) on level 1, and two leaves on level 0.
const d = {
  id: [10, 11, 12, 13],
  level: [1, 1, 0, 0],
  k: [32, 31, 0, 0],
  x: [0, 0.5, 0.25, 0.75],
  y: [0, 0, 0.25, 0.125],
  z: [0, 0.5, 0.5, 0.625],
  coord_bits: 32,
  query: { type: "locate", point: [0.7, 0.1, 0.6], touched: [10, 11, 13, 99], reads: [10, 11, 13], lines: 2 },
} as unknown as Tree3Dump;

describe("cells", () => {
  it("takes the side from k and the grid size", () => {
    expect(cellOf(d, 0)).toEqual({ min: [0, 0, 0], side: 1 });
    expect(cellOf(d, 1)).toEqual({ min: [0.5, 0, 0.5], side: 0.5 });
    expect(cellOf(d, 2).side).toBeCloseTo(2 ** -32, 20);
  });
  it("picks internal nodes of one level and the stored points", () => {
    expect(internalRows(d, 1)).toEqual([0, 1]);
    expect(internalRows(d, 0)).toEqual([]);
    expect(pointRows(d)).toEqual([2, 3]);
    expect(pointRows(d, 1)).toEqual([]); // no point reaches level 1 in this tree
  });
  it("counts the internal nodes and the points of a level separately", () => {
    expect(levelCounts(d, 1)).toEqual({ cells: 2, points: 0 });
    expect(levelCounts(d, 0)).toEqual({ cells: 0, points: 2 });
    expect(levelCounts(d, 5)).toEqual({ cells: 0, points: 0 });
  });
  it("maps node ids to rows", () => {
    expect(rowById(d).get(12)).toBe(2);
  });
});

describe("scene coordinates", () => {
  it("centres the unit cube on the origin", () => {
    expect(toScene([0, 0.5, 1])).toEqual([-0.5, 0, 0.5]);
    expect(Array.from(pointPositions(d, [3]))).toEqual([0.25, -0.375, 0.125]);
  });
  it("gives 12 edges per box, each between two corners of the cell", () => {
    const e = boxEdges([{ min: [0, 0, 0], side: 1 }]);
    expect(e.length).toBe(12 * 6);
    for (let i = 0; i < 12; i++) {
      const [a, b] = [Array.from(e.slice(i * 6, i * 6 + 3)), Array.from(e.slice(i * 6 + 3, i * 6 + 6))];
      const differing = a.filter((v, j) => v !== b[j]).length;
      expect(differing).toBe(1); // an edge changes exactly one axis
      expect(Math.abs(a.reduce((s, v, j) => s + Math.abs(v - b[j]), 0))).toBeCloseTo(1);
    }
  });
});

describe("filled boxes", () => {
  it("gives 12 triangles per box, with every vertex on a corner of the cell", () => {
    const f = boxFaces([{ min: [0.5, 0, 0], side: 0.5 }]);
    expect(f.length).toBe(12 * 9);
    for (let i = 0; i < f.length; i += 3) {
      expect([0, 0.5]).toContain(f[i]); // x in scene coordinates: 0 or 0.5
      expect([-0.5, 0]).toContain(f[i + 1]);
      expect([-0.5, 0]).toContain(f[i + 2]);
    }
  });
});

describe("touched nodes", () => {
  it("splits a query's nodes into cells and points, skipping unknown ids", () => {
    const t = touchedCells(d);
    expect(t.internal).toEqual([cellOf(d, 0), cellOf(d, 1)]);
    expect(t.leaves).toEqual([[0.75, 0.125, 0.625]]);
  });
  it("keeps only the nodes of the shown level when given one", () => {
    expect(touchedCells(d, 1)).toEqual({ internal: [cellOf(d, 0), cellOf(d, 1)], leaves: [] });
    expect(touchedCells(d, 0)).toEqual({ internal: [], leaves: [[0.75, 0.125, 0.625]] });
  });
});

describe("shapes and the query path as rows", () => {
  it("shows an internal node as its cell and a leaf as its point", () => {
    expect(shapeOf(d, 1)).toEqual({ cell: cellOf(d, 1) });
    expect(shapeOf(d, 3)).toEqual({ point: [0.75, 0.125, 0.625] });
    expect(shapeOf(d, -1)).toEqual({});
    expect(shapeOf(d, 9)).toEqual({});
  });
  it("lists the rows of the touched nodes in reading order", () => {
    expect(touchedRows(d)).toEqual([0, 1, 3]);
  });
});
