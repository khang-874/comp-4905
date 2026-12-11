import { describe, expect, it } from "vitest";
import { planRuns } from "./kdPlan";
import {
  figureMatches,
  figureSet,
  KD_FIGURES,
  offered,
  SWEEP_FIGURES,
  sweepFigureMatches,
  sweepFigureSet,
  sweepFigureSettings,
} from "./paperPresets";

const fig = (id: string) => KD_FIGURES.find((f) => f.id === id)!;
const M = 1000000;

type Tuple = [number, string, string, number, number, number, boolean, number]; // n dist mode seed leaf depth shortcut dim
// The runs of a plan in the order planRuns makes them: sizes, distributions, seeds, depths, shortcuts.
const grid = (ns: number[], dists: string[], seeds: number[], depths: number[], shortcuts: boolean[]): Tuple[] =>
  ns.flatMap((n) =>
    dists.flatMap((d) =>
      seeds.flatMap((s) => depths.flatMap((dep) => shortcuts.map((sc): Tuple => [n, d, "data", s, 20, dep, sc, 2]))),
    ),
  );
const both = ["uniform", "clustered"];
const view = (v: object) => ({ queryMode: "data", leaf: 20, metric: "time", layout: "bars", aggregate: "mean", ...v });
const PCL_RUNS = grid([M], both, [1, 2], [0], [true]);
const TRIO = ["sqt", "kd", "pcl"];
// panels (c) and (d) of fig:pcl: no box of side 0.01 on clustered points
const COUNTER_CASES = [
  "locate|find a stored point|uniform",
  "locate|find a stored point|clustered",
  "box|box side 0.01, aspect 1|uniform",
  "box|box side 0.1, aspect 1|uniform",
  "box|box side 0.1, aspect 1|clustered",
];
const PCL_TIME_QUERIES = [
  "locate|find a stored point",
  "nn|nearest neighbour",
  "box|box side 0.01, aspect 1",
  "box|box side 0.1, aspect 1",
  "ball|ball diameter 0.01",
];
const L1_QUERIES = ["locate|find a stored point", "box|box side 0.01, aspect 1", "box|box side 0.1, aspect 1"];

const EXPECTED: Record<string, { figure: string; runLabel: string; pcl: boolean; view: object; runs: Tuple[] }> = {
  kdratio: {
    figure: "fig:kdratio",
    runLabel: "kdratio",
    pcl: false,
    runs: grid([M], both, [1, 2], [0], [true]),
    view: view({
      ns: [M],
      dists: both,
      queries: ["box|box side 0.01, aspect 1", "box|box side 0.1, aspect 1", "box|box side 0.1, aspect 100"],
      structures: ["kd", "sqt"],
    }),
  },
  shortcut: {
    figure: "fig:shortcut",
    runLabel: "shortcut",
    pcl: false,
    runs: grid([100000, M], both, [1, 2], [0], [false, true]),
    view: view({
      ns: [100000, M],
      dists: both,
      queries: ["box|box side 0.1, aspect 1"],
      structures: ["kd", "sqtOff", "sqt"],
    }),
  },
  "pcl-a": {
    figure: "fig:pcl",
    runLabel: "pcl",
    pcl: true,
    runs: PCL_RUNS,
    view: view({ ns: [M], dists: ["uniform"], queries: PCL_TIME_QUERIES, structures: TRIO }),
  },
  "pcl-b": {
    figure: "fig:pcl",
    runLabel: "pcl",
    pcl: true,
    runs: PCL_RUNS,
    view: view({ ns: [M], dists: ["clustered"], queries: PCL_TIME_QUERIES, structures: TRIO }),
  },
  "pcl-l1": {
    figure: "fig:pcl",
    runLabel: "pcl",
    pcl: true,
    runs: PCL_RUNS,
    view: view({
      ns: [M],
      dists: both,
      queries: L1_QUERIES,
      metric: "l1",
      cases: COUNTER_CASES,
      structures: TRIO,
    }),
  },
  "pcl-llc": {
    figure: "fig:pcl",
    runLabel: "pcl",
    pcl: true,
    runs: PCL_RUNS,
    view: view({
      ns: [M],
      dists: both,
      queries: L1_QUERIES,
      metric: "llc",
      cases: COUNTER_CASES,
      structures: TRIO,
    }),
  },
  "updates-pair": {
    figure: "fig:updates",
    runLabel: "pcl",
    pcl: true,
    runs: PCL_RUNS,
    view: view({ ns: [M], dists: both, queries: ["update|erase + insert pairs (n pairs)"], structures: TRIO }),
  },
  "updates-split": {
    figure: "fig:updates",
    runLabel: "updates",
    pcl: false,
    runs: grid([100000, M], ["uniform"], [1, 2, 3], [0], [true]),
    view: view({
      ns: [100000, M],
      dists: ["uniform"],
      queries: ["update split|erase", "update split|insert"],
      aggregate: "median",
      bySize: true,
      structures: ["sqt", "kd"],
    }),
  },
  pcldepth: {
    figure: "fig:pcldepth",
    runLabel: "pcldepth",
    pcl: true,
    runs: grid([M], ["clustered"], [1], [8, 10, 12, 14], [true]),
    view: view({
      ns: [M],
      dists: ["clustered"],
      queries: ["locate|find a stored point", "box|box side 0.1, aspect 1"],
      layout: "depth",
    }),
  },
  machines: {
    figure: "tab:machines",
    runLabel: "machines",
    pcl: false,
    runs: grid([M], ["uniform"], [1, 2], [0], [true]),
    view: view({
      ns: [M],
      dists: ["uniform"],
      queries: [
        "locate|find a stored point",
        "nn|nearest neighbour",
        "box|box side 0.01, aspect 1",
        "box|box side 0.1, aspect 1",
        "ball|ball diameter 0.1",
      ],
      structures: ["sqt", "kd"],
    }),
  },
};

describe("paper presets", () => {
  it("keeps only what the server offers, in the preset's order", () => {
    expect(offered(["baseline", "tower32", "tombstone32"], ["tower32", "baseline"])).toEqual(["baseline", "tower32"]);
  });

  it("has the ten figures in order, unique titles, one-sentence captions without LaTeX", () => {
    expect(KD_FIGURES.map((f) => f.id)).toEqual(Object.keys(EXPECTED));
    expect(new Set(KD_FIGURES.map((f) => f.title)).size).toBe(10);
    for (const f of KD_FIGURES) {
      expect(f.caption.endsWith(".")).toBe(true);
      expect(f.caption.includes("\\")).toBe(false);
      expect(f.caption.slice(0, -1).includes(". ")).toBe(false);
    }
  });

  it.each(Object.keys(EXPECTED))("pins every setting of %s", (id) => {
    const e = EXPECTED[id];
    const f = fig(id);
    expect(f.figure).toBe(e.figure);
    expect(f.runLabel).toBe(e.runLabel);
    expect(figureSet(f)).toBe(`paper ${e.runLabel}`);
    expect(f.plan.pcl).toBe(e.pcl);
    expect(f.view).toEqual(e.view);
    const tuples = planRuns(f.plan).map((r) => [r.n, r.dist, r.mode, r.seed, r.leaf, r.depth, r.shortcut, r.dim]);
    expect(tuples).toEqual(e.runs);
  });
});

describe("figureMatches", () => {
  const f = fig("pcldepth");
  it("holds for the figure's own plan, in any order", () => {
    expect(figureMatches(f.plan, f)).toBe(true);
    expect(figureMatches({ ...f.plan, depths: [...f.plan.depths].reverse() }, f)).toBe(true);
  });
  it("fails when any setting differs", () => {
    expect(figureMatches({ ...f.plan, sizes: [100000] }, f)).toBe(false);
    expect(figureMatches({ ...f.plan, dists: ["uniform"] }, f)).toBe(false);
    expect(figureMatches({ ...f.plan, depths: [8] }, f)).toBe(false);
    expect(figureMatches({ ...f.plan, seeds: [1, 2] }, f)).toBe(false);
    expect(figureMatches({ ...f.plan, shortcuts: [false, true] }, f)).toBe(false);
    expect(figureMatches({ ...f.plan, leaves: [10] }, f)).toBe(false);
    expect(figureMatches({ ...f.plan, modes: ["uniform"] }, f)).toBe(false);
    expect(figureMatches({ ...f.plan, pcl: false }, f)).toBe(false);
  });
  it("ignores the depths when the figure has no PCL", () => {
    const g = fig("kdratio");
    expect(figureMatches({ ...g.plan, depths: [8] }, g)).toBe(true);
  });
});

describe("sweep figure presets", () => {
  const sw = (id: string) => SWEEP_FIGURES.find((f) => f.id === id)!;
  const base = { ops: ["locate"], alloc: "arena", sim_queries: 20000, warmup_frac: 0.2 };
  const SIM4 = ["baseline", "compact", "compact32", "tower32"];
  const PAIR = ["baseline", "tower32"];
  const simReq = {
    ...base,
    ns: [100000, M],
    dists: ["uniform"],
    query_mode: "uniform",
    variants: SIM4,
    seed: 1,
    group: "uniform",
  };
  const plReq = {
    ...base,
    ns: [100000],
    dists: ["uniform"],
    query_mode: "uniform",
    variants: PAIR,
    seed: 1,
    breakdown: true,
    group: "uniform",
  };
  const hw = (group: string, n: number, seed: number, where: object, query_mode: string) => ({
    ...base,
    ns: [n],
    ...where,
    query_mode,
    variants: PAIR,
    seed,
    queries: 200000,
    repeats: 5,
    hardware: true,
    group,
  });
  const ALL = ["geonames-2m.csv", "nyctaxi-2m.csv", "other.csv"];

  it("has the five presets in order, unique titles, one-sentence captions without LaTeX", () => {
    expect(SWEEP_FIGURES.map((f) => f.id)).toEqual([
      "simulated-l1",
      "simulated-ll",
      "perlevel-a",
      "perlevel-b",
      "hardware",
    ]);
    expect(new Set(SWEEP_FIGURES.map((f) => f.title)).size).toBe(5);
    expect(sw("perlevel-b").title.startsWith("fig. perlevel (b)")).toBe(true);
    for (const f of SWEEP_FIGURES) {
      expect(f.caption.endsWith(".")).toBe(true);
      expect(f.caption.includes("\\")).toBe(false);
      expect(f.caption.slice(0, -1).includes(". ")).toBe(false);
    }
  });

  it.each([
    [
      "simulated-l1",
      "fig:simulated",
      "simulated",
      [simReq],
      { kind: "sizebars", metric: "L1", variants: SIM4, ns: [100000, M] },
    ],
    [
      "simulated-ll",
      "fig:simulated",
      "simulated",
      [simReq],
      { kind: "sizebars", metric: "last", variants: SIM4, ns: [100000, M] },
    ],
    ["perlevel-a", "fig:perlevel", "perlevel", [plReq], { kind: "onelocate", variants: PAIR, n: 100000 }],
    [
      "perlevel-b",
      "fig:perlevel",
      "perlevel",
      [plReq],
      { kind: "perlevel", variants: PAIR, n: 100000, cacheLevel: "L1" },
    ],
  ])("pins every setting of %s", (id, figure, runLabel, run, view) => {
    const f = sw(id as string);
    expect(f.figure).toBe(figure);
    expect(f.runLabel).toBe(runLabel);
    expect(f.requests([])).toEqual({ run, missing: [] });
    expect(f.view).toEqual(view);
  });

  it("hardware: four groups, two seeds each, in order, when both data sets are listed", () => {
    const f = sw("hardware");
    expect(f.figure).toBe("fig:hardware");
    expect(f.runLabel).toBe("hardware");
    const u = { dists: ["uniform"] };
    const geo = { dataset: "geonames-2m.csv" };
    const taxi = { dataset: "nyctaxi-2m.csv" };
    expect(f.requests(ALL)).toEqual({
      run: [
        hw("uniform 100k", 100000, 1, u, "uniform"),
        hw("uniform 100k", 100000, 2, u, "uniform"),
        hw("uniform 1M", M, 1, u, "uniform"),
        hw("uniform 1M", M, 2, u, "uniform"),
        hw("GeoNames 1M", M, 1, geo, "data"),
        hw("GeoNames 1M", M, 2, geo, "data"),
        hw("taxi 1M", M, 1, taxi, "data"),
        hw("taxi 1M", M, 2, taxi, "data"),
      ],
      missing: [],
    });
    expect(f.view).toEqual({
      kind: "vsbaseline",
      variant: "tower32",
      baseline: "baseline",
      groups: ["uniform 100k", "uniform 1M", "GeoNames 1M", "taxi 1M"],
    });
  });

  it("hardware: leaves out a group whose data set is not listed and names its file", () => {
    const r = sw("hardware").requests([]);
    expect(r.run.map((q) => q.group)).toEqual(["uniform 100k", "uniform 100k", "uniform 1M", "uniform 1M"]);
    expect(r.missing).toEqual(["geonames-2m.csv", "nyctaxi-2m.csv"]);
    const some = sw("hardware").requests(["nyctaxi-2m.csv"]);
    expect(some.missing).toEqual(["geonames-2m.csv"]);
    expect(some.run.length).toBe(6);
  });

  it("stays within the server's limit of 200 runs per request, and never mixes dataset with dists", () => {
    for (const f of SWEEP_FIGURES) {
      for (const q of f.requests(ALL).run) {
        expect(q.ns.length * q.variants.length * q.ops.length * (q.dists?.length ?? 1)).toBeLessThanOrEqual(200);
        expect(q.dataset !== undefined && q.dists !== undefined).toBe(false);
      }
    }
  });
});

describe("sweep figure settings on the form", () => {
  const sw = (id: string) => SWEEP_FIGURES.find((f) => f.id === id)!;
  it("maps each figure to the form's visible settings", () => {
    expect(sweepFigureSettings(sw("perlevel-b"))).toEqual({
      dim: 2,
      sizes: [100000],
      dists: ["uniform"],
      variants: ["baseline", "tower32"],
      ops: ["locate"],
      seeds: 1,
    });
    expect(sweepFigureSettings(sw("simulated-l1")).sizes).toEqual([100000, 1000000]);
    expect(sweepFigureSettings(sw("simulated-l1")).variants).toEqual(["baseline", "compact", "compact32", "tower32"]);
    const h = sweepFigureSettings(sw("hardware"));
    expect(h.seeds).toBe(2);
    expect(h.dists).toEqual(["uniform"]);
  });
  it("names the result set paper <runLabel>", () => {
    expect(sweepFigureSet(sw("perlevel-a"))).toBe("paper perlevel");
  });
  it("matches its own settings in any order, and fails when one differs", () => {
    const f = sw("simulated-l1");
    const s = sweepFigureSettings(f);
    expect(sweepFigureMatches(s, f)).toBe(true);
    expect(sweepFigureMatches({ ...s, sizes: [...s.sizes].reverse(), variants: [...s.variants].reverse() }, f)).toBe(
      true,
    );
    expect(sweepFigureMatches({ ...s, sizes: [2000] }, f)).toBe(false);
    expect(sweepFigureMatches({ ...s, variants: ["baseline"] }, f)).toBe(false);
    expect(sweepFigureMatches({ ...s, ops: ["locate", "nn"] }, f)).toBe(false);
    expect(sweepFigureMatches({ ...s, dists: ["clustered"] }, f)).toBe(false);
    expect(sweepFigureMatches({ ...s, seeds: 2 }, f)).toBe(false);
    expect(sweepFigureMatches({ ...s, dim: 3 }, f)).toBe(false);
  });
  it("leaves out what the server lacks on the figure's side", () => {
    const f = sw("simulated-l1");
    const s = sweepFigureSettings(f);
    const avail = { dists: ["uniform"], variants: ["baseline", "tower32"], ops: ["locate"] };
    expect(sweepFigureMatches({ ...s, variants: ["baseline", "tower32"] }, f, avail)).toBe(true);
  });
});
