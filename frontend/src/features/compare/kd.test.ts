import { describe, expect, it } from "vitest";
import type { KdRow, MixedRow, ResultDoc, Run } from "@/api/client";
import type { Source } from "@/features/curves/metrics";
import {
  countLabel,
  decadeTicks,
  depthOf,
  fmtMetric,
  labelLines,
  fmtNs,
  kdDefaultView,
  kdBars,
  kdDepthSeries,
  kdEntries,
  kdFitView,
  kdSetOptions,
  kdSets,
  leafOf,
  sizeLabel,
  mixedChoices,
  mixedSeries,
  shortcutOf,
} from "./kd";

const row = (group: string, what: string, structure: string, detail: string, ns: number, results?: number): KdRow => ({
  group,
  what,
  structure,
  detail,
  ns_per_op: ns,
  results_per_op: results,
});

const kdRun = (dist: string, mode: string, leaf: number | undefined, rows: KdRow[], kd: object = {}, n = 1000): Run =>
  ({
    config: { n, dist, alloc: "arena", query_mode: mode },
    kd: { n, kd_leaf: leaf, pinned_cpu: 0, rows, ...kd },
  }) as unknown as Run;

const source = (runs: Run[], shown = false, label = "", created = "2026-01-01T00:00:00"): Source => ({
  name: "a.json",
  shown,
  doc: { machine: { host: "h" }, label, created, runs } as unknown as ResultDoc,
});

// All bars of a set at its first size, distribution, query mode and leaf size (what the tab draws by default), or at
// the given size.
const barsOf = (sources: Source[], set: string, over: object = {}) => {
  const o = kdSetOptions(sources, set);
  return kdBars(sources, set, kdFitView(o, over));
};

describe("kd comparison", () => {
  const rows = [
    row("box", "box side 0.1", "sqt", "eps 0.0", 20, 500),
    row("box", "box side 0.1", "sqt", "eps 0.1", 15),
    row("box", "box side 0.1", "kd", "exact", 80, 500),
    row("nn", "nearest neighbour", "sqt", "eps 0.0", 300),
    row("nn", "nearest neighbour", "kd", "eps 0.0", 100),
    row("update", "erase + insert pairs", "sqt", "ns per update", 900),
    row("update", "erase + insert pairs", "kd", "logarithmic forest", 450),
    row("after updates", "nearest neighbour", "sqt", "eps 0", 400),
    row("after updates", "nearest neighbour", "kd", "logarithmic forest, eps 0", 200),
    row("after updates", "nearest neighbour", "sqt rebuilt", "", 10),
  ];
  const scaled = (factor: number, seed: number, dist = "uniform", leaf: number | undefined = 20, n = 1000) => {
    const r = kdRun(
      dist,
      "data",
      leaf,
      rows.map((x) => ({ ...x, ns_per_op: x.ns_per_op * factor })),
    );
    return { ...r, config: { ...r.config, seed, n } } as Run;
  };

  it("takes the leaf size from the file, from the label of older files, or the library default", () => {
    expect(leafOf(kdRun("uniform", "data", undefined, []))).toBe(10);
    expect(leafOf(kdRun("uniform", "data", undefined, []), "kdleaf 40 data seed 1")).toBe(40);
    expect(leafOf(kdRun("uniform", "data", 5, []), "kdleaf 40 data seed 1")).toBe(5);
  });

  it("lists every result set at every setting, newest first, using files whether or not they are ticked", () => {
    const sets = [
      source([scaled(1, 1, "uniform", 10)], false, "kd3 data seed 1", "2026-11-09T18:00:00"),
      source(
        [scaled(1, 1, "uniform", 20), scaled(1, 1, "nested", 20)],
        false,
        "kdleaf 20 data seed 1",
        "2026-11-10T10:00:00",
      ),
      source([scaled(3, 2, "uniform", 20)], false, "kdleaf 20 data seed 2", "2026-11-10T10:05:00"),
      source([scaled(1, 1, "uniform", 20)], false, "kdfast 20 data seed 1", "2026-11-12T00:00:00"), // an experiment, left out
    ];
    const e = kdEntries(sets);
    expect(e.map((x) => [x.set, x.dist, x.leaf, x.seeds])).toEqual([
      ["kdleaf 20 data", "uniform", 20, [1, 2]],
      ["kdleaf 20 data", "nested", 20, [1]],
      ["kd3 data", "uniform", 10, [1]],
    ]);
    expect(e[0].created).toBe("2026-11-10T10:05:00");
  });

  it("takes the exact quadtree row and divides by the kd-tree's, averaging the seeds of one entry", () => {
    const sets = [source([scaled(1, 1)], false, "x seed 1"), source([scaled(3, 2)], false, "x seed 2")];
    const cells = barsOf(sets, "x");
    expect(cells.map((c) => c.label)).toEqual([
      "nearest neighbour",
      "box 10% × 10% · area 1%",
      "erase + insert pairs",
      "nearest neighbour after updates", // the second nearest-neighbour query, on the updated trees
    ]);
    const box = cells.find((c) => c.group === "box")!;
    expect(box.sqt).toBe(40); // (20 + 60) / 2
    expect(box.kd).toBe(160);
    expect(box.ratio).toBeCloseTo(0.25);
    expect(box.results).toBe(500);
    expect(box.runs).toBe(2);
  });

  it("compares the erase, insert and locate rows of the update split, whatever the detail text", () => {
    const split = (what: string, structure: string, detail: string, ns: number) =>
      row("update split", what, structure, detail, ns);
    const run = kdRun("uniform", "data", 20, [
      split("erase", "sqt", "ns per erase, in a mixed erase/insert run", 480),
      split("erase", "kd", "logarithmic forest, removePoint", 80),
      split("insert", "sqt", "ns per insert, in a mixed erase/insert run", 360),
      split("insert", "kd", "logarithmic forest, addPoints", 600),
      split("locate victims", "sqt", "contains, tree not updated", 270),
      split("locate victims", "kd", "nearest at distance 0, forest not updated", 880),
    ]);
    const sets = [source([{ ...run, config: { ...run.config, seed: 1 } } as Run], false, "x seed 1")];
    const cells = barsOf(sets, "x").filter((c) => c.group === "update split");
    expect(cells.map((c) => c.label)).toEqual(["erase", "insert", "locate victims"]);
    expect(cells.map((c) => c.ratio)).toEqual([6, 0.6, 270 / 880]);
  });

  it("keeps entries apart: another set, size or setting is not mixed in", () => {
    const sets = [
      source([scaled(100, 1)], false, "old seed 1", "2026-11-09T00:00:00"),
      source([scaled(1, 1)], false, "new seed 1", "2026-11-10T00:00:00"),
      source([scaled(7, 1, "uniform", 20, 5000)], false, "new seed 1", "2026-11-10T00:00:00"),
    ];
    const box = (set: string, n: number) => barsOf(sets, set, { ns: [n] }).find((c) => c.group === "box")!.sqt;
    expect(box("old", 1000)).toBe(2000);
    expect(box("new", 1000)).toBe(20);
    expect(box("new", 5000)).toBe(140);
    expect(barsOf(sets, "nothing")).toEqual([]);
  });

  it("names query sizes as fractions of the width and the area", () => {
    expect(sizeLabel("box side 0.1, aspect 1")).toBe("box 10% × 10% · area 1%");
    expect(sizeLabel("box side 0.001, aspect 1")).toBe("box 0.1% × 0.1% · area 0.0001%");
    expect(sizeLabel("box side 0.1, aspect 100")).toBe("box 100% × 1% · area 1%");
    expect(sizeLabel("box side 0.100")).toBe("box 10% × 10% · area 1%");
    expect(sizeLabel("ball diameter 0.1")).toBe("ball 10% across · area 0.79%");
    expect(sizeLabel("nearest neighbour")).toBe("nearest neighbour");
  });

  it("says how much each time was measured over", () => {
    expect(countLabel({ group: "box", queries: 2000 })).toBe("2,000 queries");
    expect(countLabel({ group: "update", queries: 2000000 })).toBe("2,000,000 updates");
    expect(countLabel({ group: "build", queries: 0 })).toBe("one build");
    expect(countLabel({ group: "nn", queries: undefined })).toBe("");
  });

  it("groups entries into result sets", () => {
    const sets = [
      source(
        [scaled(1, 1, "uniform", 20), scaled(1, 1, "nested", 20), scaled(1, 1, "nested", 20, 5000)],
        false,
        "a seed 1",
        "2026-11-10T00:00:00",
      ),
      source([scaled(1, 1, "diagonal", 10)], false, "b seed 1", "2026-11-11T00:00:00"),
    ];
    const all = kdSets(kdEntries(sets));
    expect(all.map((s) => [s.set, s.entries.length])).toEqual([
      ["b", 1],
      ["a", 3],
    ]);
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

describe("kd comparison on a data set", () => {
  it("names the entry by the data set, and keeps two data sets apart", () => {
    const run = (dataset: string): Run =>
      ({
        config: { n: 1000, dist: "csv", dataset, alloc: "arena", query_mode: "data" },
        kd: { n: 1000, kd_leaf: 20, pinned_cpu: -1, rows: [] },
      }) as unknown as Run;
    const entries = kdEntries([source([run("taxi.csv"), run("mine.csv")], false, "kd run 10:00:00 seed 1")]);
    expect(entries.map((e) => e.dist).sort()).toEqual(["mine.csv", "taxi.csv"]);
    expect(new Set(entries.map((e) => e.key)).size).toBe(2);
  });
});

describe("kd comparison on 3D points", () => {
  it("keeps a 3D run apart from the 2D run of the same distribution and size", () => {
    const run = (dim?: number): Run =>
      ({
        config: { n: 1000, dist: "uniform", alloc: "arena", query_mode: "data", ...(dim ? { dim } : {}) },
        kd: { n: 1000, kd_leaf: 20, pinned_cpu: -1, rows: [] },
      }) as unknown as Run;
    const entries = kdEntries([source([run(), run(3)], false, "kd run 10:00:00 seed 1")]);
    expect(entries.map((e) => e.dist).sort()).toEqual(["uniform", "uniform 3D"]);
    expect(new Set(entries.map((e) => e.key)).size).toBe(2);
  });
});

describe("tombstone rows of the kd comparison", () => {
  const rows = [
    row("update", "erase + insert pairs (n pairs)", "sqt", "ns per update", 900),
    row("update", "erase + insert pairs (n pairs)", "sqt tombstone", "dead threshold 0.5", 500),
    row("update", "erase + insert pairs (n pairs)", "sqt tombstone", "dead threshold never", 400),
    row("update", "erase + insert pairs (n pairs)", "kd", "logarithmic forest", 450),
    row("after updates", "nearest neighbour", "sqt", "eps 0", 400),
    row("after updates", "nearest neighbour", "sqt tombstone", "dead threshold 0.5; 9000 nodes, eps 0", 520),
    row("after updates", "nearest neighbour", "kd", "logarithmic forest, eps 0", 200),
    row("after updates", "nearest neighbour, after 10% of n pairs", "sqt tombstone", "dead threshold 0.5", 410),
  ];
  const sources = [source([kdRun("uniform", "data", 20, rows)])];

  it("shows the first tombstone row of a run beside the quadtree and the kd-tree, and leaves the ratio alone", () => {
    const cells = barsOf(sources, "(no label)");
    const update = cells.find((c) => c.group === "update")!;
    expect([update.sqt, update.tomb, update.kd, update.ratio]).toEqual([900, 500, 450, 2]);
    const nn = cells.find((c) => c.group === "after updates")!;
    expect([nn.sqt, nn.tomb, nn.kd]).toEqual([400, 520, 200]);
    // a row that has no kd-tree counterpart makes a bar without a ratio
    expect(cells.map((c) => [c.label, c.ratio])).toEqual([
      ["erase + insert pairs (n pairs)", 2],
      ["nearest neighbour after updates", 2],
      ["nearest neighbour after updates", undefined], // the tombstone-only row "after 10% of n pairs"
    ]);
  });

  it("has no tombstone value where the file has none", () => {
    const plain = [
      source([
        kdRun(
          "uniform",
          "data",
          20,
          rows.filter((r) => r.structure !== "sqt tombstone"),
        ),
      ]),
    ];
    expect(barsOf(plain, "(no label)").every((c) => c.tomb === undefined)).toBe(true);
  });
});

describe("pcl rows of the kd comparison", () => {
  const rows = [
    row("locate", "find a stored point", "sqt", "", 100),
    row("locate", "find a stored point", "kd", "nearest at distance 0", 50),
    row("locate", "find a stored point", "pcl", "nearest at distance 0", 400),
    row("locate", "find a stored point", "pcl", "voxel occupied (isVoxelOccupiedAtPoint)", 10),
  ];

  it("shows the first pcl row of an operation beside the others, and leaves the ratio alone", () => {
    const sources = [source([kdRun("uniform", "data", 20, rows)])];
    const [c] = barsOf(sources, "(no label)");
    expect([c.sqt, c.kd, c.pcl, c.ratio]).toEqual([100, 50, 400, 2]);
  });

  it("has no pcl value where the file has none", () => {
    const sources = [source([kdRun("uniform", "data", 20, rows.slice(0, 2))])];
    expect(barsOf(sources, "(no label)")[0].pcl).toBeUndefined();
  });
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

  it("keeps the tombstone lines apart from the tower32 'never rebuild' line, by threshold, never last", () => {
    const tomb = (dead: number, u: number, ns: number): MixedRow => ({
      ...mrow(0, u, ns, ns / 2),
      structure: "tombstone32",
      dead_threshold: dead,
    });
    const withTomb = [
      source([run([mrow(0, 1, 50, 40), tomb(-1, 1, 20), tomb(0.5, 1, 30), tomb(0.5, 10, 90), tomb(0.25, 1, 35)])]),
    ];
    const s = mixedSeries(withTomb, { dist: "nested", what: "box side 0.100" });
    expect(s.map((x) => [x.rebuildEvery, x.deadThreshold])).toEqual([
      [0, undefined],
      [0, 0.25],
      [0, 0.5],
      [0, -1],
    ]);
    expect(s[0].points[0].ns).toBe(50); // the tower32 line is not mixed with the tombstone rows
    expect(s[2].points.map((p) => [p.updatesPerQuery, p.ns])).toEqual([
      [1, 30],
      [10, 90],
    ]);
  });
});

describe("kd chart axis", () => {
  it("wraps a query's name into short lines under its column, at words and at ' · '", () => {
    expect(labelLines("box 10% × 10% · area 1%")).toEqual(["box 10% × 10%", "area 1%"]);
    expect(labelLines("erase + insert pairs (n pairs)")).toEqual(["erase + insert", "pairs (n pairs)"]);
    expect(labelLines("nearest neighbour after updates")).toEqual(["nearest", "neighbour after", "updates"]);
    expect(labelLines("find a stored point")).toEqual(["find a stored", "point"]);
    expect(labelLines("insert")).toEqual(["insert"]);
    for (const l of labelLines("box 0.316% × 0.0316% · area 0.0001%")) expect(l.length).toBeLessThanOrEqual(20);
  });

  it("writes a counter without a unit and a time with one", () => {
    expect(fmtMetric("time", 1500)).toBe("1.5 µs");
    expect(fmtMetric("l1", 0.25)).toBe("0.25");
    expect(fmtMetric("llc", 12.34)).toBe("12");
    expect(fmtMetric("l1", 1234.5)).toBe("1,235");
  });

  it("writes times with a unit", () => {
    expect(fmtNs(446)).toBe("446 ns");
    expect(fmtNs(1903)).toBe("1.9 µs");
    expect(fmtNs(1245903)).toBe("1.2 ms");
    expect(fmtNs(1000)).toBe("1 µs");
  });

  it("covers the times with powers of ten", () => {
    expect(decadeTicks([446, 236319])).toEqual([100, 1000, 10000, 100000, 1000000]);
    expect(decadeTicks([1000])).toEqual([1000, 10000]);
    expect(decadeTicks([])).toEqual([1, 10]);
  });
});

describe("kd view", () => {
  const r = (n: number, dist: string, rows: KdRow[], kd: object = {}) => kdRun(dist, "data", 10, rows, kd, n);

  it("two runs that differ only in the shortcut are two entries of one set", () => {
    const src = source(
      [r(1000, "uniform", [], { shortcut: true }), r(1000, "uniform", [], { shortcut: false })],
      false,
      "s",
    );
    const e = kdEntries([src]);
    expect(e).toHaveLength(2);
    expect(e.map((x) => x.shortcut).sort()).toEqual([false, true]);
    const sets = kdSets(e);
    expect(sets).toHaveLength(1);
    expect(sets[0].entries).toHaveLength(2);
  });

  it("an old file without shortcut or pcl_depth reads as shortcut on, depth 0", () => {
    const run = r(1000, "uniform", []);
    expect(shortcutOf(run)).toBe(true);
    expect(depthOf(run)).toBe(0);
    expect(depthOf(r(1000, "uniform", [], { pcl_depth: 6 }))).toBe(6);
  });

  const box = row("box", "box side 0.1", "sqt", "eps 0.0", 1);
  const loc = row("locate", "locate", "sqt", "", 1);
  const set = source(
    [r(1000, "uniform", [box, loc]), r(100, "clustered", [box, loc], { pcl_depth: 6 })],
    false,
    "p seed 1",
  );

  it("kdSetOptions lists sizes ascending, distributions, query modes, leaves, depths and the queries in group order", () => {
    const o = kdSetOptions([set], "p");
    expect(o.ns).toEqual([100, 1000]);
    expect([...o.dists].sort()).toEqual(["clustered", "uniform"]);
    expect(o.queryModes).toEqual(["data"]);
    expect(o.leaves).toEqual([10]);
    expect(o.depths).toEqual([]); // each (size, distribution) cell has one depth
    expect(o.queries.map((q) => q.id)).toEqual(["locate|locate", "box|box side 0.1"]);
    expect(o.queries[1].label).toBe("box 10% × 10% · area 1%");
    expect(o.queries[1].group).toBe("box");
  });

  it("kdFitView drops values the set lacks and falls back when nothing is left", () => {
    const o = kdSetOptions([set], "p");
    const d = kdDefaultView(o);
    expect(d).toMatchObject({
      ns: [100],
      queryMode: "data",
      leaf: 10,
      metric: "time",
      layout: "bars",
      aggregate: "mean",
    });
    expect(d.queries).toEqual(o.queries.map((q) => q.id));
    const v = kdFitView(o, { ns: [5], dists: ["zipf", o.dists[0]], queries: ["nope|x"] });
    expect(v.ns).toEqual([100]);
    expect(v.dists).toEqual([o.dists[0]]);
    expect(v.queries).toEqual(d.queries);
  });

  it("kdFitView keeps a list the user emptied on purpose (None in a checklist), unlike one the set lacks", () => {
    const o = kdSetOptions([set], "p");
    const v = kdFitView(o, { ns: [], dists: [], queries: [] });
    expect(v.ns).toEqual([]);
    expect(v.dists).toEqual([]);
    expect(v.queries).toEqual([]);
    expect(kdBars([set], "p", v)).toEqual([]);
  });

  it("kdFitView picks the set's first depth when it has several and the wanted one is absent", () => {
    const o = kdSetOptions([set], "p");
    expect(kdFitView(o, { depth: 6 }).depth).toBeUndefined();
    const several = source(
      [r(1000, "uniform", [box], { pcl_depth: 6 }), r(1000, "uniform", [box], { pcl_depth: 8 })],
      false,
      "m",
    );
    const m = kdSetOptions([several], "m");
    expect(m.depths).toEqual([6, 8]);
    expect(kdFitView(m, {}).depth).toBe(6);
    expect(kdFitView(m, { depth: 9 }).depth).toBe(6);
    expect(kdFitView(m, { depth: 8 }).depth).toBe(8);
    const one = kdSetOptions([source([r(1000, "uniform", [box])], false, "q")], "q");
    expect(kdFitView(one, { depth: 6 }).depth).toBeUndefined();
  });
});

describe("kd bars and depth series", () => {
  const r = (n: number, dist: string, rows: KdRow[], kd: object = {}) => kdRun(dist, "data", 10, rows, kd, n);
  const q1 = (st: string, ns: number, extra: Partial<KdRow> = {}) => ({
    ...row("box", "box side 0.1", st, st === "sqt" ? "eps 0.0" : "", ns),
    ...extra,
  });
  const q2 = (st: string, ns: number) => row("locate", "locate", st, "", ns);
  const view = (o: object = {}) => {
    const v = kdDefaultView({
      ns: [100],
      dists: ["uniform"],
      queryModes: ["data"],
      leaves: [10],
      depths: [0],
      queries: [],
    });
    return { ...v, queries: ["box|box side 0.1", "locate|locate"], ...o };
  };

  it("kdBars gives one bar per ticked query, size and distribution, in that order", () => {
    const runs = [100, 1000].flatMap((n) =>
      ["uniform", "clustered"].map((d) => r(n, d, [q1("sqt", 1), q1("kd", 2), q2("sqt", 1), q2("kd", 2)])),
    );
    const bars = kdBars([source(runs, false, "s")], "s", view({ ns: [1000, 100], dists: ["clustered", "uniform"] }));
    expect(bars).toHaveLength(8);
    expect(bars[0]).toMatchObject({ query: "box|box side 0.1", n: 100, dist: "clustered" });
    expect(bars.map((b) => [b.n, b.dist]).slice(0, 4)).toEqual([
      [100, "clustered"],
      [100, "uniform"],
      [1000, "clustered"],
      [1000, "uniform"],
    ]);
    expect(bars[4].query).toBe("locate|locate");
  });

  it("a view with cases draws only those (query, distribution) pairs, as a paper panel does", () => {
    const runs = ["uniform", "clustered"].map((d) => r(100, d, [q1("sqt", 1), q1("kd", 2), q2("sqt", 1), q2("kd", 2)]));
    const bars = kdBars(
      [source(runs, false, "s")],
      "s",
      view({
        dists: ["uniform", "clustered"],
        cases: ["box|box side 0.1|uniform", "locate|locate|uniform", "locate|locate|clustered"],
      }),
    );
    expect(bars.map((b) => [b.query, b.dist])).toEqual([
      ["box|box side 0.1", "uniform"],
      ["locate|locate", "uniform"],
      ["locate|locate", "clustered"],
    ]);
  });

  it("bySize groups the bars by point count first, then by query", () => {
    const runs = [100, 1000].map((n) => r(n, "uniform", [q1("sqt", 1), q1("kd", 2), q2("sqt", 1), q2("kd", 2)]));
    const bars = kdBars([source(runs, false, "s")], "s", view({ ns: [100, 1000], bySize: true }));
    expect(bars.map((b) => [b.n, b.query])).toEqual([
      [100, "box|box side 0.1"],
      [100, "locate|locate"],
      [1000, "box|box side 0.1"],
      [1000, "locate|locate"],
    ]);
  });

  it("shortcut off and on are separate series, never averaged", () => {
    const on = r(100, "uniform", [q1("sqt", 10), q1("kd", 20)], { shortcut: true });
    const off = r(100, "uniform", [q1("sqt", 40), q1("kd", 20)], { shortcut: false });
    const [b] = kdBars([source([on, off], false, "s")], "s", view());
    expect(b).toMatchObject({ sqt: 10, sqtOff: 40, kd: 20, ratio: 0.5, runs: 2 });
  });

  it("median across seeds when asked", () => {
    const runs = [1, 2, 9].map((x) => r(100, "uniform", [q1("sqt", x), q1("kd", 5)]));
    const src = [source(runs, false, "s")];
    expect(kdBars(src, "s", view({ aggregate: "median" }))[0].sqt).toBe(2);
    expect(kdBars(src, "s", view({ aggregate: "mean" }))[0].sqt).toBe(4);
  });

  it("counter metrics read the row's counter and skip nulls", () => {
    const run = r(100, "uniform", [q1("sqt", 1, { "L1d-load-misses": 33 }), q1("kd", 2, { "L1d-load-misses": null })]);
    const [b] = kdBars([source([run], false, "s")], "s", view({ metric: "l1" }));
    expect(b.sqt).toBe(33);
    expect(b.kd).toBeUndefined();
    expect(b.ratio).toBeUndefined();
  });

  it("unticked queries are not drawn", () => {
    const run = r(100, "uniform", [q1("sqt", 1), q1("kd", 2), q2("sqt", 1), q2("kd", 2)]);
    const bars = kdBars([source([run], false, "s")], "s", view({ queries: ["locate|locate"] }));
    expect(bars.map((b) => b.query)).toEqual(["locate|locate"]);
  });

  it("the bars layout counts only the runs at the view's depth", () => {
    const a = r(100, "uniform", [q1("pcl", 7)], { pcl_depth: 6 });
    const b = r(100, "uniform", [q1("pcl", 9)], { pcl_depth: 8 });
    const src = [source([a, b], false, "s")];
    expect(kdBars(src, "s", view({ depth: 8 }))[0].pcl).toBe(9);
    expect(kdBars(src, "s", view())[0].pcl).toBe(7);
  });

  it("an automatic-depth set with two sizes (depth 6 and 8) has no depth choice and draws both sizes", () => {
    const a = r(100, "uniform", [q1("pcl", 7)], { pcl_depth: 6 });
    const b = r(1000, "uniform", [q1("pcl", 9)], { pcl_depth: 8 });
    const src = [source([a, b], false, "s")];
    const o = kdSetOptions(src, "s");
    expect(o.depths).toEqual([]);
    const only = kdBars(src, "s", kdFitView(o, { ns: [1000], queries: ["box|box side 0.1"] }));
    expect(only.map((x) => [x.n, x.pcl])).toEqual([[1000, 9]]);
    const both = kdBars(src, "s", kdFitView(o, { ns: [100, 1000], queries: ["box|box side 0.1"] }));
    expect(both.map((x) => [x.n, x.pcl])).toEqual([
      [100, 7],
      [1000, 9],
    ]);
  });

  it("a depth sweep (8, 10, 12, 14 at one size) offers those depths and filters its bars to one", () => {
    const runs = [8, 10, 12, 14].map((d) => r(1000, "uniform", [q1("pcl", d)], { pcl_depth: d }));
    const other = r(100, "uniform", [q1("pcl", 1)], { pcl_depth: 6 });
    const src = [source([...runs, other], false, "s")];
    const o = kdSetOptions(src, "s");
    expect(o.depths).toEqual([8, 10, 12, 14]);
    const q = ["box|box side 0.1"];
    const v = kdFitView(o, { ns: [100, 1000], queries: q, depth: 12 });
    expect(kdBars(src, "s", v).map((x) => [x.n, x.pcl])).toEqual([
      [100, 1], // a cell with one depth keeps its runs
      [1000, 12],
    ]);
    const w = kdFitView(o, { ns: [100, 1000], queries: q, depth: 99 });
    expect(kdBars(src, "s", w).map((x) => [x.n, x.pcl])).toEqual([
      [100, 1],
      [1000, 8], // depth 99 falls to the set's first, 8
    ]);
  });

  it("has no ratio where the kd-tree's value is 0, and the depth series drops a PCL value of 0", () => {
    const l1 = (st: string, v: number) => ({ ...q1(st, 1), "L1d-load-misses": v });
    const a = r(100, "uniform", [l1("sqt", 5), l1("kd", 0), l1("pcl", 0)], { pcl_depth: 8 });
    const b = r(100, "uniform", [l1("pcl", 3)], { pcl_depth: 10 });
    const src = [source([a, b], false, "s")];
    expect(kdBars(src, "s", view({ metric: "l1" }))[0].ratio).toBeUndefined();
    const lines = kdDepthSeries(src, "s", view({ metric: "l1" }));
    expect(lines[0].points).toEqual([{ depth: 10, pcl: 3 }]);
  });

  it("kdDepthSeries gives PCL against depth with the quadtree from the same runs", () => {
    const a = r(100, "uniform", [q1("pcl", 7), q1("sqt", 10), q1("kd", 4)], { pcl_depth: 10 });
    const b = r(100, "uniform", [q1("pcl", 5), q1("sqt", 20), q1("kd", 6)], { pcl_depth: 8 });
    const lines = kdDepthSeries([source([a, b], false, "s")], "s", view());
    expect(lines).toHaveLength(1);
    expect(lines[0].points).toEqual([
      { depth: 8, pcl: 5 },
      { depth: 10, pcl: 7 },
    ]);
    expect(lines[0].sqt).toBe(15);
    expect(lines[0].kd).toBe(5);
  });
});
