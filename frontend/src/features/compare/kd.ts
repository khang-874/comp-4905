// The comparison with nanoflann's kd-tree (sqt_bench --mode kd) and the update-and-query workload (--mode mixed), as
// tables to draw. Plain functions, no React.

import type { KdRow, MixedRow, Run } from "@/api/client";
import type { Source } from "@/features/curves/metrics";

export const KD_GROUPS = ["locate", "nn", "box", "ball", "update", "build", "after updates"];

// These runs ignore the ticks of the Miss curves tab: a kd comparison is one file per distribution, query mode,
// leaf size and seed, and ticking hundreds of files by hand would not be usable.
const allRuns = (sources: Source[]): Run[] => sources.flatMap((s) => s.doc.runs);

// The nanoflann leaf size of a run: recorded since --kd-leaf; the sweep files made before that carry it in their label
// ("kdleaf 20 data seed 1"); otherwise the library default.
export const leafOf = (r: Run, label = "") => r.kd?.kd_leaf ?? Number(/kdleaf (\d+)/.exec(label)?.[1] ?? 10);

// Every run with a kd comparison, with its leaf size. The "kdfast" files come from a boundary-walk experiment that was
// not kept (docs/findings.md, "Small queries"), so they are left out.
const kdRuns = (sources: Source[]) =>
  sources
    .filter((s) => !s.doc.label.startsWith("kdfast"))
    .flatMap((s) => s.doc.runs.filter((r) => r.kd).map((run) => ({ run, leaf: leafOf(run, s.doc.label) })));

export interface KdWhere {
  n: number;
  dist: string;
  queryMode: string;
  leaf: number;
}

export interface KdChoices {
  ns: number[];
  dists: string[];
  queryModes: string[];
  leaves: number[];
}

export function kdChoices(sources: Source[]): KdChoices {
  const runs = kdRuns(sources);
  return {
    ns: [...new Set(runs.map((r) => r.run.config.n))].sort((a, b) => a - b),
    dists: [...new Set(runs.map((r) => r.run.config.dist))].sort(),
    queryModes: [...new Set(runs.map((r) => r.run.config.query_mode ?? "uniform"))].sort(),
    leaves: [...new Set(runs.map((r) => r.leaf))].sort((a, b) => a - b),
  };
}

export interface KdCell {
  group: string;
  what: string;
  sqt: number; // ns per operation, mean over the runs (seeds)
  kd: number;
  ratio: number; // sqt / kd: below 1 the quadtree is faster
  results?: number;
  runs: number;
}

// The quadtree row that stands for a query: exact (eps 0) where there is an eps, and for balls the ball query.
const wanted = (r: KdRow) =>
  r.structure === "sqt" &&
  (["", "eps 0", "eps 0.0", "eps 0.0, ball query"].includes(r.detail) || ["update", "build"].includes(r.group));

export function kdCompare(sources: Source[], where: KdWhere): KdCell[] {
  const acc = new Map<string, { group: string; what: string; sqt: number[]; kd: number[]; results: number[] }>();
  for (const { run, leaf } of kdRuns(sources)) {
    if (
      run.config.n !== where.n ||
      run.config.dist !== where.dist ||
      (run.config.query_mode ?? "uniform") !== where.queryMode
    )
      continue;
    if (leaf !== where.leaf || !run.kd) continue;
    const first = new Set<string>();
    for (const r of run.kd.rows) {
      const id = `${r.group}|${r.what}`;
      const side = wanted(r) ? "sqt" : r.structure === "kd" ? "kd" : undefined;
      if (!side || first.has(`${id}|${side}`)) continue; // the first matching row of this run
      first.add(`${id}|${side}`);
      const a = acc.get(id) ?? { group: r.group, what: r.what, sqt: [], kd: [], results: [] };
      a[side].push(r.ns_per_op);
      if (side === "kd" && r.results_per_op !== undefined) a.results.push(r.results_per_op);
      acc.set(id, a);
    }
  }
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const cells: KdCell[] = [];
  for (const a of acc.values()) {
    if (!a.sqt.length || !a.kd.length) continue;
    const sqt = mean(a.sqt);
    const kd = mean(a.kd);
    cells.push({
      group: a.group,
      what: a.what,
      sqt,
      kd,
      ratio: sqt / kd,
      results: a.results.length ? mean(a.results) : undefined,
      runs: Math.min(a.sqt.length, a.kd.length),
    });
  }
  const rank = (g: string) => (KD_GROUPS.includes(g) ? KD_GROUPS.indexOf(g) : KD_GROUPS.length);
  return cells.sort((x, y) => rank(x.group) - rank(y.group));
}

export interface MixedWhere {
  dist: string;
  what: string; // "box side 0.100"
}

export function mixedChoices(sources: Source[]): { dists: string[]; whats: string[] } {
  const runs = allRuns(sources).filter((r) => r.mixed);
  return {
    dists: [...new Set(runs.map((r) => r.config.dist))].sort(),
    whats: [...new Set(runs.flatMap((r) => r.mixed!.rows.map((x) => x.what)))].sort(),
  };
}

export interface MixedSeries {
  rebuildEvery: number; // 0 = never
  points: { updatesPerQuery: number; ns: number; query: number; rebuild: number; results: number }[];
}

// Cost of a round (updates, one query and the share of rebuilds) by updates per query, one line per rebuild policy,
// averaged over the runs of the distribution (seeds).
export function mixedSeries(sources: Source[], where: MixedWhere): MixedSeries[] {
  const acc = new Map<string, MixedRow[]>();
  for (const run of allRuns(sources)) {
    if (!run.mixed || run.config.dist !== where.dist) continue;
    for (const r of run.mixed.rows) {
      if (r.what !== where.what) continue;
      const id = `${r.rebuild_every}|${r.updates_per_query}`;
      acc.set(id, [...(acc.get(id) ?? []), r]);
    }
  }
  const mean = (rows: MixedRow[], f: (r: MixedRow) => number) => rows.reduce((a, r) => a + f(r), 0) / rows.length;
  const byPolicy = new Map<number, MixedSeries>();
  for (const [id, rows] of acc) {
    const [every, u] = id.split("|").map(Number);
    const s = byPolicy.get(every) ?? { rebuildEvery: every, points: [] };
    s.points.push({
      updatesPerQuery: u,
      ns: mean(rows, (r) => r.ns_per_round),
      query: mean(rows, (r) => r.query_ns),
      rebuild: mean(rows, (r) => r.rebuild_ns_per_round),
      results: mean(rows, (r) => r.results_per_query),
    });
    byPolicy.set(every, s);
  }
  const out = [...byPolicy.values()].sort((a, b) => a.rebuildEvery - b.rebuildEvery);
  for (const s of out) s.points.sort((a, b) => a.updatesPerQuery - b.updatesPerQuery);
  return out;
}
