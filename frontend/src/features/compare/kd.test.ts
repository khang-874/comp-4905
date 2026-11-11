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

const source = (runs: Run[], shown = false, label = "", created = "2026-01-01T00:00:00"): Source => ({
  name: "a.json",
  shown,
  doc: { machine: { host: "h" }, label, created, runs } as unknown as ResultDoc,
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
    const cells = kdCompare(sources, { n: 1000, dist: "uniform", queryMode: "data", leaf: 10 }).cells;
    expect(cells.map((c) => c.what)).toEqual(["nearest neighbour", "box side 0.1", "erase + insert pairs"]);
    const box = cells.find((c) => c.group === "box")!;
    expect(box.sqt).toBe(20);
    expect(box.kd).toBe(80);
    expect(box.ratio).toBeCloseTo(0.25);
    expect(box.results).toBe(500);
  });

  it("keeps sizes apart", () => {
    expect(kdCompare(sources, { n: 5000, dist: "uniform", queryMode: "data", leaf: 10 }).cells).toEqual([]);
  });

  it("draws only the newest result set and says which, averaging its seeds", () => {
    const withSeed = (seed: number, factor: number) => {
      const r = kdRun(
        "uniform",
        "data",
        20,
        rows.map((x) => ({ ...x, ns_per_op: x.ns_per_op * factor })),
      );
      return { ...r, config: { ...r.config, seed } } as Run;
    };
    const sets = [
      source([withSeed(1, 100)], false, "kd3 data seed 1", "2026-11-09T18:00:00"), // an older campaign
      source([withSeed(1, 1)], false, "kdleaf 20 data seed 1", "2026-11-10T10:00:00"),
      source([withSeed(2, 3)], false, "kdleaf 20 data seed 2", "2026-11-10T10:05:00"),
    ];
    const { cells, used } = kdCompare(sets, { n: 1000, dist: "uniform", queryMode: "data", leaf: 20 });
    expect(used).toEqual({ set: "kdleaf 20 data", created: "2026-11-10T10:05:00", seeds: [1, 2], olderSets: 1 });
    expect(cells.find((c) => c.group === "box")!.sqt).toBe(40); // (20 + 60) / 2: the old 100x set is not in it
    expect(kdCompare(sets, { n: 9, dist: "uniform", queryMode: "data", leaf: 20 }).used).toBeUndefined();
  });

  it("lists the sets, newest first, and draws a chosen older one on its own", () => {
    const old = kdRun(
      "uniform",
      "data",
      10,
      rows.map((x) => ({ ...x, ns_per_op: x.ns_per_op * 5 })),
    );
    const now = kdRun("uniform", "data", 10, rows);
    const sets = [
      source([old], false, "kd3 data seed 1", "2026-11-09T18:00:00"),
      source([now], false, "kdleaf 10 data seed 1", "2026-11-10T10:00:00"),
    ];
    const where = { n: 1000, dist: "uniform", queryMode: "data", leaf: 10 };
    const all = kdCompare(sets, where);
    expect(all.sets.map((x) => x.set)).toEqual(["kdleaf 10 data", "kd3 data"]);
    expect(all.used?.set).toBe("kdleaf 10 data");
    const prev = kdCompare(sets, { ...where, set: "kd3 data" });
    expect(prev.used).toMatchObject({ set: "kd3 data", olderSets: 1 });
    expect(prev.cells.find((c) => c.group === "box")!.sqt).toBe(100);
    expect(kdCompare(sets, { ...where, set: "nothing" }).used?.set).toBe("kdleaf 10 data"); // falls back to the newest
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
    const box = kdCompare(two, { n: 1000, dist: "uniform", queryMode: "data", leaf: 20 }).cells.find(
      (c) => c.group === "box",
    )!;
    expect(box.sqt).toBe(40);
    expect(box.runs).toBe(2);
    expect(kdCompare(two, { n: 1000, dist: "uniform", queryMode: "data", leaf: 10 }).cells).toEqual([]);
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
