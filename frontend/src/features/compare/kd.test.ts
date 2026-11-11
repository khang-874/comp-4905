import { describe, expect, it } from "vitest";
import type { KdRow, MixedRow, ResultDoc, Run } from "@/api/client";
import type { Source } from "@/features/curves/metrics";
import { kdChoices, kdCompare, leafOf, mixedChoices, mixedSeries } from "./kd";

const row = (group: string, what: string, structure: string, detail: string, ns: number, results?: number): KdRow => ({
  group,
  what,
  structure,
  detail,
  ns_per_op: ns,
  results_per_op: results,
});

const kdRun = (dist: string, mode: string, leaf: number | undefined, rows: KdRow[]): Run =>
  ({
    config: { n: 1000, dist, alloc: "arena", query_mode: mode },
    kd: { n: 1000, kd_leaf: leaf, pinned_cpu: 0, rows },
  }) as unknown as Run;

const source = (runs: Run[], shown = false): Source => ({
  name: "a.json",
  shown,
  doc: { machine: { host: "h" }, label: "", runs } as unknown as ResultDoc,
});

describe("kd comparison", () => {
  const rows = [
    row("box", "box side 0.1", "sqt", "eps 0.0", 20, 500),
    row("box", "box side 0.1", "sqt", "eps 0.1", 15),
    row("box", "box side 0.1", "kd", "exact", 80, 500),
    row("nn", "nearest neighbour", "sqt", "eps 0.0", 300),
    row("nn", "nearest neighbour", "kd", "eps 0.0", 100),
    row("update", "erase + insert pairs", "sqt", "ns per update", 900),
    row("update", "erase + insert pairs", "kd", "logarithmic forest", 450),
    row("after updates", "nearest neighbour", "sqt rebuilt", "", 10),
  ];
  const sources = [source([kdRun("uniform", "data", undefined, rows), kdRun("uniform", "data", 20, rows)])];

  it("lists what was run, using every file whether or not it is ticked", () => {
    expect(kdChoices(sources)).toEqual({ ns: [1000], dists: ["uniform"], queryModes: ["data"], leaves: [10, 20] });
    expect(leafOf(kdRun("uniform", "data", undefined, []))).toBe(10);
    expect(leafOf(kdRun("uniform", "data", undefined, []), "kdleaf 40 data seed 1")).toBe(40);
    expect(leafOf(kdRun("uniform", "data", 5, []), "kdleaf 40 data seed 1")).toBe(5);
  });

  it("takes the exact quadtree row and divides by the kd-tree's", () => {
    const cells = kdCompare(sources, { n: 1000, dist: "uniform", queryMode: "data", leaf: 10 });
    expect(cells.map((c) => c.what)).toEqual(["nearest neighbour", "box side 0.1", "erase + insert pairs"]);
    const box = cells.find((c) => c.group === "box")!;
    expect(box.sqt).toBe(20);
    expect(box.kd).toBe(80);
    expect(box.ratio).toBeCloseTo(0.25);
    expect(box.results).toBe(500);
  });

  it("keeps sizes apart", () => {
    expect(kdCompare(sources, { n: 5000, dist: "uniform", queryMode: "data", leaf: 10 })).toEqual([]);
  });

  it("averages seeds and ignores other leaf sizes", () => {
    const two = [
      source([
        kdRun("uniform", "data", 20, rows),
        kdRun(
          "uniform",
          "data",
          20,
          rows.map((r) => ({ ...r, ns_per_op: r.ns_per_op * 3 })),
        ),
      ]),
    ];
    const box = kdCompare(two, { n: 1000, dist: "uniform", queryMode: "data", leaf: 20 }).find(
      (c) => c.group === "box",
    )!;
    expect(box.sqt).toBe(40);
    expect(box.runs).toBe(2);
    expect(kdCompare(two, { n: 1000, dist: "uniform", queryMode: "data", leaf: 10 })).toEqual([]);
  });
});

const mrow = (every: number, u: number, ns: number, query: number): MixedRow => ({
  what: "box side 0.100",
  updates_per_query: u,
  rebuild_every: every,
  rounds: 100,
  rebuilds: 0,
  results_per_query: 1000,
  ns_per_round: ns,
  update_ns_per_round: 0,
  query_ns: query,
  rebuild_ns_per_round: 0,
});

describe("mixed workload", () => {
  const run = (rows: MixedRow[]) =>
    ({
      config: { n: 1000, dist: "nested", alloc: "arena" },
      mixed: { n: 1000, pinned_cpu: 0, rows },
    }) as unknown as Run;
  const sources = [
    source([run([mrow(0, 10, 100, 80), mrow(0, 1, 50, 40), mrow(1000, 1, 30, 10)]), run([mrow(0, 1, 70, 60)])]),
  ];

  it("offers the distributions and boxes", () => {
    expect(mixedChoices(sources)).toEqual({ dists: ["nested"], whats: ["box side 0.100"] });
  });

  it("has a line per rebuild policy, sorted, averaging the seeds", () => {
    const s = mixedSeries(sources, { dist: "nested", what: "box side 0.100" });
    expect(s.map((x) => x.rebuildEvery)).toEqual([0, 1000]);
    expect(s[0].points.map((p) => p.updatesPerQuery)).toEqual([1, 10]);
    expect(s[0].points[0].ns).toBe(60);
    expect(s[1].points[0].query).toBe(10);
    expect(mixedSeries(sources, { dist: "uniform", what: "box side 0.100" })).toEqual([]);
  });
});
