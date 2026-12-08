import { describe, expect, it } from "vitest";
import type { TreeDump } from "@/api/client";
import {
  ancestors,
  buildChildren,
  buildReplay,
  downRow,
  drawnCount,
  flattenTree,
  hitNode,
  levelAtStep,
  levelCounts,
} from "./layout";
import { edgePositions, fitCamera, inView } from "./treeGeometry";
import { layoutTree } from "./treeLayout";

// Level 1: root cell (k=2) holding one leaf. Level 0: the same root, which holds a
// child cell (k=1, top-left) and a leaf, and the child cell holds a leaf.
// coord_bits = 2, so the root has side 1 and the k=1 cell has side 0.5.
const t = {
  coord_bits: 2,
  levels: 2,
  id: [10, 11, 20, 21, 22, 23],
  level: [1, 1, 0, 0, 0, 0],
  k: [2, 0, 2, 1, 0, 0],
  x: [0, 0.25, 0, 0, 0.25, 0.75],
  y: [0, 0.25, 0, 0, 0.25, 0.75],
  parent: [-1, 10, -1, 20, 21, 20],
  down: [20, 22, -1, -1, -1, -1],
} as unknown as TreeDump;
const nodeRow = new Map(t.id.map((id, r) => [id, r]));

describe("level counts", () => {
  it("counts the internal nodes and the points of a level separately", () => {
    expect(levelCounts(t, 1)).toEqual({ cells: 1, points: 1 });
    expect(levelCounts(t, 0)).toEqual({ cells: 2, points: 2 });
    expect(levelCounts(t, 5)).toEqual({ cells: 0, points: 0 });
  });
});

describe("structure layout", () => {
  it("replays the top level first, big cells before small, parents before children", () => {
    const r = buildReplay(t);
    expect(r.order.map((row) => t.id[row])).toEqual([10, 11, 20, 21, 22, 23]);
    expect(r.start).toEqual([2, 0]);
    for (let i = 0; i < t.id.length; i++) {
      const p = nodeRow.get(t.parent[i]);
      if (p !== undefined) expect(r.rank[p]).toBeLessThan(r.rank[i]);
    }
  });

  it("counts drawn nodes per level and finds the level being built", () => {
    const r = buildReplay(t);
    expect([0, 1, 2, 3, 6].map((s) => drawnCount(r, 1, s))).toEqual([0, 1, 2, 2, 2]);
    expect([0, 1, 2, 3, 6].map((s) => drawnCount(r, 0, s))).toEqual([0, 0, 0, 1, 4]);
    expect([0, 2, 3, 6].map((s) => levelAtStep(r, s))).toEqual([1, 1, 0, 0]);
  });

  it("derives children, ancestors and the cell one level down", () => {
    const kids = buildChildren(t, nodeRow);
    expect(kids.get(2)).toEqual([3, 5]);
    expect(ancestors(t, nodeRow, 4)).toEqual([3, 2]);
    expect(downRow(t, nodeRow, 0)).toBe(2);
    expect(downRow(t, nodeRow, 2)).toBeUndefined();
  });

  it("flattens only expanded nodes and hides unbuilt ones", () => {
    const kids = buildChildren(t, nodeRow);
    expect(flattenTree([2], kids, new Set(), () => true)).toEqual([{ row: 2, depth: 0, hasKids: true }]);
    const rows = flattenTree([2], kids, new Set([2, 3]), (r) => r !== 5).map((x) => [x.row, x.depth]);
    expect(rows).toEqual([
      [2, 0],
      [3, 1],
      [4, 2],
    ]);
  });

  it("hit tests leaves by radius, then the smallest cell", () => {
    const rows = [2, 3, 4, 5];
    expect(hitNode(t, rows, 4, 0.26, 0.25, 0.02)).toBe(4);
    expect(hitNode(t, rows, 4, 0.1, 0.1, 0.02)).toBe(3);
    expect(hitNode(t, rows, 4, 0.6, 0.1, 0.02)).toBe(2);
    expect(hitNode(t, rows, 1, 0.1, 0.1, 0.02)).toBe(2);
  });
});

describe("node diagram layout", () => {
  const kids = buildChildren(t, nodeRow);
  const all = () => true;

  it("shows only roots when nothing is open, and children of open nodes", () => {
    expect(layoutTree([2], kids, new Set(), all).nodes.map((n) => n.row)).toEqual([2]);
    const l = layoutTree([2], kids, new Set([2, 3]), all);
    expect(l.nodes.map((n) => [n.row, n.y])).toEqual([
      [2, 0],
      [3, 1],
      [4, 2],
      [5, 1],
    ]);
    expect(l.height).toBe(3);
  });

  it("centres a parent over its children and keeps leaves on separate slots", () => {
    const l = layoutTree([2], kids, new Set([2, 3]), all);
    const x = (row: number) => l.nodes.find((n) => n.row === row)!.x;
    expect(x(4)).toBe(0);
    expect(x(5)).toBe(1);
    expect(x(3)).toBe(0);
    expect(x(2)).toBe(0.5);
    expect(l.width).toBe(2);
  });

  it("leaves out nodes the replay has not built", () => {
    const l = layoutTree([2], kids, new Set([2, 3]), (r) => r !== 5 && r !== 4);
    expect(l.nodes.map((n) => n.row)).toEqual([2, 3]);
    expect(l.nodes[0].hasKids).toBe(true);
  });
});

describe("treeGeometry", () => {
  const layout = {
    nodes: [
      { row: 0, x: 0.5, y: 0, parent: -1, hasKids: true, open: true },
      { row: 1, x: 0, y: 1, parent: 0, hasKids: false, open: false },
      { row: 2, x: 1, y: 1, parent: 0, hasKids: false, open: false },
    ],
    width: 2,
    height: 2,
  };
  it("emits one segment per child, depth growing downward", () => {
    const e = edgePositions(layout);
    expect(e.length).toBe(2 * 6);
    expect(Array.from(e.slice(0, 6))).toEqual([15, -0, 0, 0, -46, 0]);
  });
  it("fits the whole diagram in the view", () => {
    const cam = fitCamera(layout, 300, 200);
    expect(cam.cx).toBe(15);
    expect(cam.cy).toBe(-23);
    expect(inView(cam, 300, 200, 0, -46, 0)).toBe(true);
    expect(inView({ ...cam, zoom: 100 }, 300, 200, 0, -46)).toBe(false);
  });
});
