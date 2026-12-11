// The settings the report's experiments use: one preset per figure, for the Compare with libraries tab (KD_FIGURES) and
// the Compare variants tab (SWEEP_FIGURES). A reader who cloned the repository chooses the paper's settings, then runs
// them on their own machine. Plain data and functions, no React.

import type { KdView } from "./kd";
import type { PlanInput } from "./kdPlan";

// Compare with libraries: one preset per figure of the paper's kd comparison. Each has the runs that make the figure
// (plan, in the paper's order of sizes, distributions and seeds) and how the tab shows them (view). The settings are the
// ones the result files and scripts behind the figure used (docs/results-index.md); a reader runs a preset on their own
// machine and compares with the paper's numbers.
export interface KdFigure {
  id: string;
  figure: string; // the paper's LaTeX label
  title: string; // the name in the dropdown
  caption: string; // the paper's caption, in one sentence
  runLabel: string; // the run label without the seed: runs are named "<runLabel> seed <s>"
  plan: PlanInput;
  view: Partial<KdView>;
}

// The name the runs of a figure make up as one result set.
export const figureSet = (f: KdFigure) => `paper ${f.runLabel}`;

const M = 1000000;
const both = ["uniform", "clustered"];
const plan = (p: Partial<PlanInput> & Pick<PlanInput, "sizes" | "dists" | "seeds">): PlanInput => ({
  source: "generated",
  dim: 2,
  modes: ["data"],
  leaves: [20],
  pcl: false,
  depths: [0],
  shortcuts: [true],
  ...p,
});

const LOCATE = "locate|find a stored point";
const NN = "nn|nearest neighbour";
const BOX_S = "box|box side 0.01, aspect 1";
const BOX_L = "box|box side 0.1, aspect 1";
const view = (v: Partial<KdView> & Pick<KdView, "queries">): Partial<KdView> => ({
  ns: [M],
  dists: both,
  queryMode: "data",
  leaf: 20,
  metric: "time",
  layout: "bars",
  aggregate: "mean",
  ...v,
});

// The structures of fig:pcl and fig:updates (b), in the figure's order.
const TRIO = ["sqt", "kd", "pcl"];
// Panels (c) and (d) of fig:pcl show these five cases only (no box of side 0.01 on clustered points).
const COUNTER_CASES = [
  `${LOCATE}|uniform`,
  `${LOCATE}|clustered`,
  `${BOX_S}|uniform`,
  `${BOX_L}|uniform`,
  `${BOX_L}|clustered`,
];

// pcl-a, pcl-b, pcl-l1, pcl-llc and updates-pair are all read from the same runs (labels "pcl seed 1/2", as
// scripts/run_pcl.sh makes them).
const PCL_PLAN = plan({ sizes: [M], dists: both, seeds: [1, 2], pcl: true });

export const KD_FIGURES: KdFigure[] = [
  {
    // Result files "rerun step2 kd shortcut-on data seed 1" and "seed 2" (results/khang-tran-pc-2026-11-22T20-46-06.json
    // and ...T20-52-26; scripts/make_figures.py), uniform and clustered, mean of two seeds.
    id: "kdratio",
    figure: "fig:kdratio",
    title: "Box queries, uniform and clustered (fig. kdratio)",
    caption: "Time of three box queries on nanoflann and the skip quadtree, uniform and clustered points.",
    runLabel: "kdratio",
    plan: plan({ sizes: [M], dists: both, seeds: [1, 2] }),
    // "box side 0.1, aspect 100" is the thin box whose ratios (0.92 uniform, 0.31 clustered) the text quotes.
    // The figure draws the kd-tree's bar first.
    view: view({ queries: [BOX_S, BOX_L, "box|box side 0.1, aspect 100"], structures: ["kd", "sqt"] }),
  },
  {
    // Shortcut off and on, no PCL (the figure has none, and PCL on 1,000,000 clustered points costs 6 times the time).
    id: "shortcut",
    figure: "fig:shortcut",
    title: "Whole-cell shortcut off and on (fig. shortcut)",
    caption: "Time of a box query of side 0.1 with the whole-cell shortcut off and on, against the kd-tree.",
    runLabel: "shortcut",
    plan: plan({ sizes: [100000, M], dists: both, seeds: [1, 2], shortcuts: [false, true] }),
    // The figure's order: kd-tree, shortcut off, shortcut on.
    view: view({ ns: [100000, M], queries: [BOX_L], structures: ["kd", "sqtOff", "sqt"] }),
  },
  {
    // Part 1 of scripts/run_pcl.sh: PCL at its automatic depth (8 at 1,000,000 points). Panel (a): uniform points
    // only, as the figure draws one panel per distribution.
    id: "pcl-a",
    figure: "fig:pcl",
    title: "PCL octree, time per query, uniform (fig. pcl a)",
    caption: "(a) Time per query of the quadtree, nanoflann and PCL's octree on uniform points.",
    runLabel: "pcl",
    plan: PCL_PLAN,
    view: view({
      dists: ["uniform"],
      queries: [LOCATE, NN, BOX_S, BOX_L, "ball|ball diameter 0.01"],
      structures: TRIO,
    }),
  },
  {
    // Part 1 of scripts/run_pcl.sh: PCL at its automatic depth (8 at 1,000,000 points). Panel (b): clustered points
    // only, as the figure draws one panel per distribution.
    id: "pcl-b",
    figure: "fig:pcl",
    title: "PCL octree, time per query, clustered (fig. pcl b)",
    caption: "(b) Time per query of the quadtree, nanoflann and PCL's octree on clustered points.",
    runLabel: "pcl",
    plan: PCL_PLAN,
    view: view({
      dists: ["clustered"],
      queries: [LOCATE, NN, BOX_S, BOX_L, "ball|ball diameter 0.01"],
      structures: TRIO,
    }),
  },
  {
    id: "pcl-l1",
    figure: "fig:pcl",
    title: "PCL octree, L1 misses (fig. pcl c)",
    caption: "(c) L1 misses per operation from hardware counters, of the quadtree, nanoflann and PCL's octree.",
    runLabel: "pcl",
    plan: PCL_PLAN,
    view: view({ queries: [LOCATE, BOX_S, BOX_L], metric: "l1", cases: COUNTER_CASES, structures: TRIO }),
  },
  {
    id: "pcl-llc",
    figure: "fig:pcl",
    title: "PCL octree, last-level misses (fig. pcl d)",
    caption: "(d) Last-level cache misses per operation from hardware counters, of the same three structures.",
    runLabel: "pcl",
    plan: PCL_PLAN,
    view: view({ queries: [LOCATE, BOX_S, BOX_L], metric: "llc", cases: COUNTER_CASES, structures: TRIO }),
  },
  {
    id: "updates-pair",
    figure: "fig:updates",
    title: "Erase and insert pairs at 1,000,000 points (fig. updates b)",
    caption: "(b) Time of an erase followed by an insert at 1,000,000 points, mean of two seeds.",
    runLabel: "pcl",
    plan: PCL_PLAN,
    view: view({ queries: ["update|erase + insert pairs (n pairs)"], structures: TRIO }),
  },
  {
    // run_step1.sh --overlay on: the shortcut's overlay is on, as shortcuts [true] here.
    id: "updates-split",
    figure: "fig:updates",
    title: "Erase and insert on uniform points (fig. updates a)",
    caption: "(a) Time of one erase and one insert on uniform points, median of three seeds.",
    runLabel: "updates",
    plan: plan({ sizes: [100000, M], dists: ["uniform"], seeds: [1, 2, 3] }),
    view: view({
      ns: [100000, M],
      dists: ["uniform"],
      queries: ["update split|erase", "update split|insert"],
      aggregate: "median",
      bySize: true, // the figure's order: erase 100k, insert 100k, erase 1M, insert 1M
      structures: ["sqt", "kd"],
    }),
  },
  {
    id: "pcldepth",
    figure: "fig:pcldepth",
    title: "PCL octree by depth, clustered points (fig. pcldepth)",
    // The dashed quadtree line is the mean over the four depth runs; the paper used one run (473 ns), so expect small
    // differences.
    caption: "PCL's octree on clustered points as its depth grows: locate improves and a box of side 0.1 gets worse.",
    runLabel: "pcldepth",
    plan: plan({ sizes: [M], dists: ["clustered"], seeds: [1], pcl: true, depths: [8, 10, 12, 14] }),
    view: view({ dists: ["clustered"], queries: [LOCATE, BOX_L], layout: "depth" }),
  },
  {
    // Files "kd1m 20 data seed *" and "cmp new *". The paper writes "ball of radius 0.1"; the result files have only
    // "ball diameter 0.1" (no radius row), so that is the row the table used and the one asked for here.
    id: "machines",
    figure: "tab:machines",
    title: "Quadtree over nanoflann, this machine (tab. machines)",
    caption: "Time of the quadtree over nanoflann on uniform points at 1,000,000 points, on this machine.",
    runLabel: "machines",
    plan: plan({ sizes: [M], dists: ["uniform"], seeds: [1, 2] }),
    view: view({
      dists: ["uniform"],
      queries: [LOCATE, NN, BOX_S, BOX_L, "ball|ball diameter 0.1"],
      structures: ["sqt", "kd"],
    }),
  },
];

// Keep only the names this server offers (an older server may lack a variant or a distribution), in the preset's
// order.
export function offered(wanted: string[], available: string[]): string[] {
  return wanted.filter((w) => available.includes(w));
}

const sameSet = <T extends string | number | boolean>(a: T[], b: T[]) => {
  const x = [...new Set(a)].sort();
  const y = [...new Set(b)].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

// Whether a form's plan still is the figure's: the same sizes, distributions, queries, seeds, leaves, PCL and depths
// (the depths only count with PCL on) and shortcuts, in any order. A form changed by hand no longer is, and must not
// write into the paper set.
export function figureMatches(plan: PlanInput, f: KdFigure): boolean {
  const g = f.plan;
  return (
    plan.source === g.source &&
    plan.dim === g.dim &&
    plan.pcl === g.pcl &&
    sameSet(plan.sizes, g.sizes) &&
    sameSet(plan.dists, g.dists) &&
    sameSet(plan.modes, g.modes) &&
    sameSet(plan.seeds, g.seeds) &&
    sameSet(plan.leaves, g.leaves) &&
    sameSet(plan.shortcuts, g.shortcuts) &&
    (!g.pcl || sameSet(plan.depths, g.depths))
  );
}

// Compare variants: one preset per figure of the paper's variant comparison (fig:simulated, fig:perlevel,
// fig:hardware). Each makes the sweep requests (POST /api/sweep) whose runs the figure is drawn from, and says how the
// tab shows them (view). Settings: scripts/make_figures.py (docstrings of `simulated`, `perlevel`, `hardware`),
// scripts/run_step5_hw.sh (seeds 1 and 2, 200,000 operations per repeat, median of 5 repeats) and the findings
// "Baseline: where the misses of one point location come from", "Compact32 and tower32" and "Step 5, hardware". The
// field names are the ones the server reads (backend/server/main.cpp, `sweep` and `config_from`; docs/api.md).
export interface SweepRequest {
  ns: number[];
  dists?: string[];
  dataset?: string; // a name from GET /api/datasets; not together with dists
  query_mode: "uniform" | "data";
  variants: string[];
  ops: string[];
  alloc: "arena";
  seed: number;
  sim_queries: number;
  warmup_frac: number;
  queries?: number; // operations per hardware repeat
  repeats?: number;
  hardware?: boolean; // also read hardware counters
  breakdown?: boolean; // also record where the misses come from
  group: string; // the label the figure gives these runs ("uniform 100k", "GeoNames 1M", ...)
}

export type SweepFigureView =
  | { kind: "sizebars"; metric: "L1" | "last"; variants: string[]; ns: number[] }
  | { kind: "onelocate"; variants: string[]; n: number }
  | { kind: "perlevel"; variants: string[]; n: number; cacheLevel: "L1" }
  | { kind: "vsbaseline"; variant: "tower32"; baseline: "baseline"; groups: string[] };

export interface SweepFigure {
  id: string;
  figure: string; // the paper's LaTeX label
  title: string; // the name in the dropdown
  caption: string; // one sentence
  runLabel: string; // the runs make the result set "paper <runLabel>"
  requests(datasets: string[]): { run: SweepRequest[]; missing: string[] }; // datasets: names the server lists
  view: SweepFigureView;
}

const SEED = 1;
const sweepBase = { ops: ["locate"], alloc: "arena" as const, sim_queries: 20000, warmup_frac: 0.2 };
const SIM_VARIANTS = ["baseline", "compact", "compact32", "tower32"];
const PAIR = ["baseline", "tower32"];
const SIM_NS = [100000, M];

const simulatedRequests = (): { run: SweepRequest[]; missing: string[] } => ({
  run: [
    {
      ...sweepBase,
      ns: SIM_NS,
      dists: ["uniform"],
      query_mode: "uniform",
      variants: SIM_VARIANTS,
      seed: SEED,
      group: "uniform",
    },
  ],
  missing: [],
});
const perlevelRequests = (): { run: SweepRequest[]; missing: string[] } => ({
  run: [
    {
      ...sweepBase,
      ns: [100000],
      dists: ["uniform"],
      query_mode: "uniform",
      variants: PAIR,
      seed: SEED,
      breakdown: true,
      group: "uniform",
    },
  ],
  missing: [],
});

// The four groups of fig:hardware, in the figure's order; the data sets are the prepared files of docs/datasets.md.
const HW_GROUPS: { group: string; n: number; dataset?: string }[] = [
  { group: "uniform 100k", n: 100000 },
  { group: "uniform 1M", n: M },
  { group: "GeoNames 1M", n: M, dataset: "geonames-2m.csv" },
  { group: "taxi 1M", n: M, dataset: "nyctaxi-2m.csv" },
];

export const SWEEP_FIGURES: SweepFigure[] = [
  {
    id: "simulated-l1",
    figure: "fig:simulated",
    title: "fig. simulated (left): L1 misses",
    caption: "Simulated L1 misses per locate of four variants at 100,000 and 1,000,000 uniform points.",
    runLabel: "simulated",
    requests: simulatedRequests,
    view: { kind: "sizebars", metric: "L1", variants: SIM_VARIANTS, ns: SIM_NS },
  },
  {
    id: "simulated-ll",
    figure: "fig:simulated",
    title: "fig. simulated (right): last-level misses",
    caption: "Simulated last-level misses per locate of the same four variants and sizes.",
    runLabel: "simulated",
    requests: simulatedRequests,
    view: { kind: "sizebars", metric: "last", variants: SIM_VARIANTS, ns: SIM_NS },
  },
  {
    id: "perlevel-a",
    figure: "fig:perlevel",
    title: "fig. perlevel (a): nodes read and blocks touched",
    caption: "(a) Nodes read and blocks touched by one locate in the baseline and tower32 at 100,000 points.",
    runLabel: "perlevel",
    requests: perlevelRequests,
    view: { kind: "onelocate", variants: PAIR, n: 100000 },
  },
  {
    id: "perlevel-b",
    figure: "fig:perlevel",
    title: "fig. perlevel (b): L1 misses per skip level",
    caption: "(b) L1 misses of a locate on each skip level, baseline and tower32, at 100,000 points.",
    runLabel: "perlevel",
    requests: perlevelRequests,
    view: { kind: "perlevel", variants: PAIR, n: 100000, cacheLevel: "L1" },
  },
  {
    id: "hardware",
    figure: "fig:hardware",
    title: "fig. hardware: tower32 against baseline",
    caption:
      "Percent fewer simulated and measured L1 misses and less time of tower32 than the baseline, in four groups.",
    runLabel: "hardware",
    requests(datasets) {
      const run: SweepRequest[] = [];
      const missing: string[] = [];
      for (const g of HW_GROUPS) {
        if (g.dataset && !datasets.includes(g.dataset)) {
          missing.push(g.dataset);
          continue;
        }
        for (const seed of [1, 2]) {
          run.push({
            ...sweepBase,
            ns: [g.n],
            ...(g.dataset ? { dataset: g.dataset } : { dists: ["uniform"] }),
            query_mode: g.dataset ? "data" : "uniform",
            variants: PAIR,
            seed,
            queries: 200000,
            repeats: 5,
            hardware: true,
            group: g.group,
          });
        }
      }
      return { run, missing };
    },
    view: {
      kind: "vsbaseline",
      variant: "tower32",
      baseline: "baseline",
      groups: HW_GROUPS.map((g) => g.group),
    },
  },
];

// The form settings of the Compare variants tab that a figure's requests set (the data sets of the hardware figure
// have no control on the form, so they do not count).
export interface SweepSettings {
  dim: number;
  sizes: number[];
  dists: string[];
  variants: string[];
  ops: string[];
  seeds: number; // repetitions: seeds 1..seeds
}

const union = <T>(lists: T[][]): T[] => [...new Set(lists.flat())];

// What choosing the figure puts on the form.
export function sweepFigureSettings(f: SweepFigure): SweepSettings {
  const { run } = f.requests(HW_GROUPS.flatMap((g) => (g.dataset ? [g.dataset] : [])));
  return {
    dim: 2,
    sizes: union(run.map((r) => r.ns)).sort((a, b) => a - b),
    dists: union(run.map((r) => r.dists ?? [])),
    variants: union(run.map((r) => r.variants)),
    ops: union(run.map((r) => r.ops)),
    seeds: Math.max(...run.map((r) => r.seed)),
  };
}

// Whether the form still holds the figure's settings (sets compared, in any order). A form changed by hand no longer
// does and must not write into the paper set. `available` drops what the server lacks from the figure's side first.
export function sweepFigureMatches(
  form: SweepSettings,
  f: SweepFigure,
  available?: { dists: string[]; variants: string[]; ops: string[] },
): boolean {
  const g = sweepFigureSettings(f);
  const keep = (w: string[], a?: string[]) => (a ? offered(w, a) : w);
  return (
    form.dim === g.dim &&
    form.seeds === g.seeds &&
    sameSet(form.sizes, g.sizes) &&
    sameSet(form.dists, keep(g.dists, available?.dists)) &&
    sameSet(form.variants, keep(g.variants, available?.variants)) &&
    sameSet(form.ops, keep(g.ops, available?.ops))
  );
}

// The name the runs of a figure make up as one result set.
export const sweepFigureSet = (f: SweepFigure) => `paper ${f.runLabel}`;
