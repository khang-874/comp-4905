// The comparison with nanoflann's kd-tree (sqt_bench --mode kd) and the update-and-query workload (--mode mixed), as
// tables to draw. Plain functions, no React.

import type { KdRow, MixedRow, Run } from "@/api/client";
import type { Source } from "@/features/curves/metrics";

export const KD_GROUPS = ["locate", "nn", "box", "ball", "update", "update split", "after updates", "build"];

// These runs ignore the ticks of the Compare variants tab: a kd comparison is one file per distribution, query mode,
// leaf size and seed, and ticking hundreds of files by hand would not be usable.
const allRuns = (sources: Source[]): Run[] => sources.flatMap((s) => s.doc.runs);

// The nanoflann leaf size of a run: recorded since --kd-leaf; the sweep files made before that carry it in their label
// ("kdleaf 20 data seed 1"); otherwise the library default.
export const leafOf = (r: Run, label = "") => r.kd?.kd_leaf ?? Number(/kdleaf (\d+)/.exec(label)?.[1] ?? 10);

// Files made by one campaign share a label that differs only in the seed ("kdleaf 20 data seed 1", "... seed 2").
// Those are one set; its seeds are averaged and it is never mixed with another set (which may come from older code).
const setOf = (doc: { label: string }) =>
  doc.label
    .replace(/\bseed \d+\b/, "")
    .replace(/\s+/g, " ")
    .trim() || "(no label)";

// What the entry is called: the user's data set when the run was on one (its file says the dimension), else the
// distribution, with "3D" after it for 3D points (absent in 2D, as in the result files).
const distOf = (run: Run) => run.config.dataset ?? (run.config.dim === 3 ? `${run.config.dist} 3D` : run.config.dist);

// Files made before the shortcut and PCL's depth were recorded had the shortcut on and no PCL octree.
export const shortcutOf = (r: Run) => r.kd?.shortcut ?? true;
export const depthOf = (r: Run) => r.kd?.pcl_depth ?? 0;

const keyOf = (set: string, run: Run, leaf: number) =>
  [set, run.config.n, distOf(run), run.config.query_mode ?? "uniform", leaf, shortcutOf(run), depthOf(run)].join("|");

// Every run with a kd comparison. The "kdfast" files come from a boundary-walk experiment that was not kept
// (docs/findings.md, "Small queries"), so they are left out.
const kdRuns = (sources: Source[]) =>
  sources
    .filter((s) => !s.doc.label.startsWith("kdfast"))
    .flatMap((s) =>
      s.doc.runs
        .filter((r) => r.kd)
        .map((run) => {
          const set = setOf(s.doc);
          const leaf = leafOf(run, s.doc.label);
          return { run, leaf, set, created: s.doc.created, key: keyOf(set, run, leaf) };
        }),
    );

// One thing the kd tab can draw: a result set at one size, distribution, query mode and leaf size.
export interface KdEntry {
  key: string;
  set: string; // the label without the seed
  created: string; // when its newest file was made
  n: number;
  dist: string;
  queryMode: string;
  leaf: number;
  shortcut: boolean;
  depth: number; // levels of PCL's octree (0 when it was off)
  seeds: number[];
}

// Everything the result files hold, newest first.
export function kdEntries(sources: Source[]): KdEntry[] {
  const found = new Map<string, KdEntry>();
  for (const { run, leaf, set, created, key } of kdRuns(sources)) {
    const e = found.get(key) ?? {
      key,
      set,
      created,
      n: run.config.n,
      dist: distOf(run),
      queryMode: run.config.query_mode ?? "uniform",
      leaf,
      shortcut: shortcutOf(run),
      depth: depthOf(run),
      seeds: [],
    };
    if (e.created < created) e.created = created;
    const seed = run.config.seed ?? 1;
    if (!e.seeds.includes(seed)) e.seeds.push(seed);
    found.set(key, e);
  }
  return [...found.values()]
    .map((e) => ({ ...e, seeds: e.seeds.sort((x, y) => x - y) }))
    .sort((x, y) => (x.created < y.created ? 1 : x.created > y.created ? -1 : x.dist < y.dist ? -1 : 1));
}

// The result sets, newest first: one per campaign (or run from the page), each with its entries.
export interface KdSet {
  set: string;
  created: string;
  entries: KdEntry[];
}

export function kdSets(entries: KdEntry[]): KdSet[] {
  const by = new Map<string, KdSet>();
  for (const e of entries) {
    const s = by.get(e.set) ?? { set: e.set, created: e.created, entries: [] };
    if (s.created < e.created) s.created = e.created;
    s.entries.push(e);
    by.set(e.set, s);
  }
  return [...by.values()].sort((a, b) => (a.created < b.created ? 1 : a.created > b.created ? -1 : 0));
}

export const KD_DIMS = ["n", "dist", "queryMode", "leaf"] as const;
export type KdDim = (typeof KD_DIMS)[number];
export type KdPick = Partial<Record<KdDim, string>>;

// Inside one set: for each setting the values the set has, given the settings before it, and the entry that results.
// A picked value the set does not have under the earlier picks gives way to the first one it has.
export function kdResolve(set: KdSet, pick: KdPick) {
  let pool = set.entries;
  const options = {} as Record<KdDim, string[]>;
  const chosen = {} as Record<KdDim, string>;
  for (const d of KD_DIMS) {
    const vals = [...new Set(pool.map((e) => String(e[d])))];
    if (d === "n" || d === "leaf") vals.sort((a, b) => Number(a) - Number(b));
    else vals.sort();
    options[d] = vals;
    chosen[d] = pick[d] !== undefined && vals.includes(pick[d]) ? pick[d] : vals[0];
    pool = pool.filter((e) => String(e[d]) === chosen[d]);
  }
  return { options, chosen, entry: pool[0] as KdEntry | undefined };
}

// The entry a freshly fetched result document holds, so the tab can show it at once.
export function kdKeyOfDoc(doc: { label: string; runs: Run[] }): string | undefined {
  const run = doc.runs.find((r) => r.kd);
  return run && keyOf(setOf(doc), run, leafOf(run, doc.label));
}

export type KdMetric = "time" | "l1" | "llc";

// What the tab shows of one result set: which sizes and distributions are ticked, the one query mode, leaf size and
// PCL depth, which queries, and how they are drawn.
export interface KdView {
  ns: number[];
  dists: string[];
  queryMode: string;
  leaf: number;
  depth?: number; // PCL depth for the bars layout, when the set has several
  queries: string[]; // ticked query ids "group|what"
  metric: KdMetric;
  layout: "bars" | "depth";
  aggregate: "mean" | "median";
  ratios?: boolean;
}

export interface KdSetOptions {
  ns: number[];
  dists: string[];
  queryModes: string[];
  leaves: number[];
  depths: number[];
  queries: { id: string; group: string; label: string }[];
}

const distinct = <T>(xs: T[]) => [...new Set(xs)];
const ascending = (xs: number[]) => [...xs].sort((a, b) => a - b);

// What the runs of one set offer to tick.
export function kdSetOptions(sources: Source[], set: string): KdSetOptions {
  const runs = kdRuns(sources).filter((m) => m.set === set);
  const rank = (g: string) => (KD_GROUPS.includes(g) ? KD_GROUPS.indexOf(g) : KD_GROUPS.length);
  const found = new Map<string, { id: string; group: string; label: string }>();
  for (const { run } of runs)
    for (const r of run.kd?.rows ?? []) {
      const id = `${r.group}|${r.what}`;
      if (!found.has(id))
        found.set(id, {
          id,
          group: r.group,
          label: r.group === "after updates" ? "nearest neighbour after updates" : sizeLabel(r.what),
        });
    }
  return {
    ns: ascending(distinct(runs.map((m) => m.run.config.n))),
    dists: distinct(runs.map((m) => distOf(m.run))).sort(),
    queryModes: distinct(runs.map((m) => m.run.config.query_mode ?? "uniform")),
    leaves: ascending(distinct(runs.map((m) => m.leaf))),
    depths: ascending(distinct(runs.map((m) => depthOf(m.run)))),
    queries: [...found.values()].sort((a, b) => rank(a.group) - rank(b.group)), // stable: first appearance within a group
  };
}

export function kdDefaultView(o: KdSetOptions): KdView {
  return {
    ns: o.ns.slice(0, 1),
    dists: o.dists.slice(0, 1),
    queryMode: o.queryModes[0],
    leaf: o.leaves[0],
    queries: o.queries.map((q) => q.id),
    metric: "time",
    layout: "bars",
    aggregate: "mean",
  };
}

// A wanted view cut to what the set has; a list left empty by that, or a value the set lacks, takes the default's.
export function kdFitView(o: KdSetOptions, want: Partial<KdView>): KdView {
  const d = kdDefaultView(o);
  const keep = <T>(wanted: T[] | undefined, have: T[], fallback: T[]) => {
    const k = (wanted ?? []).filter((x) => have.includes(x));
    return k.length ? k : fallback;
  };
  const one = <T>(wanted: T | undefined, have: T[], fallback: T) =>
    wanted !== undefined && have.includes(wanted) ? wanted : fallback;
  return {
    ...d,
    ...want,
    ns: keep(want.ns, o.ns, d.ns),
    dists: keep(want.dists, o.dists, d.dists),
    queryMode: one(want.queryMode, o.queryModes, d.queryMode),
    leaf: one(want.leaf, o.leaves, d.leaf),
    depth:
      o.depths.length < 2
        ? undefined
        : want.depth !== undefined && o.depths.includes(want.depth)
          ? want.depth
          : o.depths[0],
    queries: keep(want.queries, d.queries, d.queries),
  };
}

// A fraction as a percentage with two or three significant digits: 0.001 -> "0.1%".
const pct = (f: number, digits = 3) => `${Number((f * 100).toPrecision(digits))}%`;

// The names the benchmark gives its queries, as sizes of the whole space: "box side 0.1, aspect 1" is a box 10% of the
// width wide and 10% tall, which is 1% of the area (the aspect shows in the two sides). Other names are left as they are.
export function sizeLabel(what: string): string {
  const box = /^box side ([\d.]+)(?:, aspect ([\d.]+))?$/.exec(what);
  if (box) {
    const s = Number(box[1]);
    const a = Number(box[2] ?? 1);
    const w = Math.min(1, s * Math.sqrt(a)); // as in the benchmark
    const h = s / Math.sqrt(a);
    return `box ${pct(w)} × ${pct(h)} · area ${pct(w * h, 2)}`;
  }
  const ball = /^ball diameter ([\d.]+)$/.exec(what);
  if (ball) {
    const s = Number(ball[1]);
    return `ball ${pct(s)} across · area ${pct((Math.PI / 4) * s * s, 2)}`;
  }
  return what;
}

// How much each time was measured over, for under the bar's name.
export function countLabel(c: Pick<KdCell, "group" | "queries">): string {
  if (c.group === "build") return "one build";
  if (c.queries === undefined) return "";
  const unit = c.group === "update" || c.group === "update split" ? "update" : "quer";
  const n = c.queries.toLocaleString("en-US");
  return unit === "update"
    ? `${n} update${c.queries === 1 ? "" : "s"}`
    : `${n} ${c.queries === 1 ? "query" : "queries"}`;
}

export interface KdCell {
  group: string;
  what: string;
  sqt: number; // ns per operation, mean over the runs (seeds)
  tomb?: number; // the tombstone tree ("sqt tombstone" rows, first rebuild threshold of the run), where the file has them
  kd: number;
  pcl?: number; // PCL's octree ("pcl" rows, first row of the run for the operation), where the file has them
  ratio: number; // sqt / kd: below 1 the quadtree is faster
  results?: number;
  queries?: number; // how many queries (updates for the update row) each time was measured over
  runs: number;
}

// The structure label of the tombstone tree's rows (sqt_bench --variant tombstone32 --mode kd). Each rebuild threshold has
// its own rows; the first one in the run is the one shown. Rows of the other structures are not touched by them.
export const TOMBSTONE = "sqt tombstone";

// PCL's octree (sqt_bench --mode kd --pcl on). A run has several PCL rows for some operations (locate, nearest
// neighbour); the first one is the exact search, which is the one shown.
export const PCL = "pcl";

// The quadtree row that stands for a query: exact (eps 0) where there is an eps, and for balls the ball query.
const wanted = (r: KdRow) =>
  r.structure === "sqt" &&
  (["", "eps 0", "eps 0.0", "eps 0.0, ball query"].includes(r.detail) ||
    ["update", "update split", "build"].includes(r.group));

type KdSide = "sqt" | "kd" | "tomb" | "pcl";

// The rows of one run that stand for a query: per query id and structure the first matching row (the exact search).
function pickRows(run: Run): { id: string; side: KdSide; row: KdRow }[] {
  const first = new Set<string>();
  const out: { id: string; side: KdSide; row: KdRow }[] = [];
  for (const r of run.kd?.rows ?? []) {
    const id = `${r.group}|${r.what}`;
    const side: KdSide | undefined = wanted(r)
      ? "sqt"
      : r.structure === "kd"
        ? "kd"
        : r.structure === TOMBSTONE
          ? "tomb"
          : r.structure === PCL
            ? "pcl"
            : undefined;
    if (!side || first.has(`${id}|${side}`)) continue;
    first.add(`${id}|${side}`);
    out.push({ id, side, row: r });
  }
  return out;
}

export function kdCompare(sources: Source[], key: string | undefined): KdCell[] {
  const acc = new Map<
    string,
    {
      group: string;
      what: string;
      sqt: number[];
      tomb: number[];
      pcl: number[];
      kd: number[];
      results: number[];
      queries: number[];
    }
  >();
  for (const { run } of kdRuns(sources).filter((m) => m.key === key)) {
    for (const { id, side, row: r } of pickRows(run)) {
      const a = acc.get(id) ?? {
        group: r.group,
        what: r.what,
        sqt: [],
        tomb: [],
        pcl: [],
        kd: [],
        results: [],
        queries: [],
      };
      a[side].push(r.ns_per_op);
      if (side === "kd" && r.results_per_op !== undefined) a.results.push(r.results_per_op);
      if (side === "kd" && r.queries !== undefined) a.queries.push(r.queries);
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
      what: a.group === "after updates" ? "nearest neighbour after updates" : sizeLabel(a.what), // its row is a nearest-neighbour query
      sqt,
      tomb: a.tomb.length ? mean(a.tomb) : undefined,
      kd,
      pcl: a.pcl.length ? mean(a.pcl) : undefined,
      ratio: sqt / kd,
      results: a.results.length ? mean(a.results) : undefined,
      queries: a.queries.length ? Math.round(mean(a.queries)) : undefined,
      runs: Math.min(a.sqt.length, a.kd.length),
    });
  }
  const rank = (g: string) => (KD_GROUPS.includes(g) ? KD_GROUPS.indexOf(g) : KD_GROUPS.length);
  return cells.sort((x, y) => rank(x.group) - rank(y.group));
}

const queryLabel = (group: string, what: string) =>
  group === "after updates" ? "nearest neighbour after updates" : sizeLabel(what);

const metricOf = (r: KdRow, metric: KdMetric): number | null | undefined =>
  metric === "time" ? r.ns_per_op : metric === "l1" ? r["L1d-load-misses"] : r["LLC-load-misses"];

const combine = (xs: number[], how: "mean" | "median") => {
  if (how === "mean") return xs.reduce((a, b) => a + b, 0) / xs.length;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

type BarSide = KdSide | "sqtOff";

// Values of the matching runs by (query, n, dist) and structure; the shortcut off is its own series. `depth` keeps the
// PCL depth in the cell too (the depth series); otherwise it is 0.
function collect(runs: ReturnType<typeof kdRuns>, view: KdView, byDepth: boolean) {
  const cells = new Map<
    string,
    {
      id: string;
      group: string;
      what: string;
      n: number;
      dist: string;
      depth: number;
      vals: Record<BarSide, number[]>;
      results: number[];
      queries: number[];
      runs: number;
    }
  >();
  for (const { run } of runs) {
    const n = run.config.n;
    const dist = distOf(run);
    const depth = byDepth ? depthOf(run) : 0;
    const seen = new Set<string>();
    for (const { id, side, row: r } of pickRows(run)) {
      if (!view.queries.includes(id)) continue;
      const key = `${id}|${n}|${dist}|${depth}`;
      const c = cells.get(key) ?? {
        id,
        group: r.group,
        what: r.what,
        n,
        dist,
        depth,
        vals: { sqt: [], sqtOff: [], tomb: [], kd: [], pcl: [] },
        results: [],
        queries: [],
        runs: 0,
      };
      const v = metricOf(r, view.metric);
      if (v !== null && v !== undefined) c.vals[side === "sqt" && !shortcutOf(run) ? "sqtOff" : side].push(v);
      if (side === "kd" && r.results_per_op !== undefined) c.results.push(r.results_per_op);
      if (side === "kd" && r.queries !== undefined) c.queries.push(r.queries);
      if (!seen.has(key)) {
        seen.add(key);
        c.runs++;
      }
      cells.set(key, c);
    }
  }
  return [...cells.values()];
}

const inView = (m: ReturnType<typeof kdRuns>[number], set: string, view: KdView) =>
  m.set === set &&
  (m.run.config.query_mode ?? "uniform") === view.queryMode &&
  m.leaf === view.leaf &&
  view.ns.includes(m.run.config.n) &&
  view.dists.includes(distOf(m.run));

export interface KdBar {
  id: string;
  query: string;
  group: string;
  label: string;
  n: number;
  dist: string;
  sqt?: number;
  sqtOff?: number;
  tomb?: number;
  kd?: number;
  pcl?: number;
  ratio?: number; // sqt / kd (sqtOff / kd when there is no sqt)
  results?: number;
  queries?: number;
  runs: number;
}

// One bar per ticked query, size and distribution of a set, in that order.
export function kdBars(sources: Source[], set: string, view: KdView): KdBar[] {
  const runs = kdRuns(sources).filter(
    (m) =>
      inView(m, set, view) && (view.layout !== "bars" || view.depth === undefined || depthOf(m.run) === view.depth),
  );
  const how = view.aggregate;
  const val = (xs: number[]) => (xs.length ? combine(xs, how) : undefined);
  const bars: KdBar[] = [];
  for (const c of collect(runs, view, false)) {
    const sqt = val(c.vals.sqt);
    const sqtOff = val(c.vals.sqtOff);
    const kd = val(c.vals.kd);
    const tomb = val(c.vals.tomb);
    const pcl = val(c.vals.pcl);
    if ([sqt, sqtOff, kd, tomb, pcl].every((x) => x === undefined)) continue;
    const base = sqt ?? sqtOff;
    bars.push({
      id: `${c.id}|${c.n}|${c.dist}`,
      query: c.id,
      group: c.group,
      label: queryLabel(c.group, c.what),
      n: c.n,
      dist: c.dist,
      sqt,
      sqtOff,
      tomb,
      kd,
      pcl,
      ratio: base !== undefined && kd !== undefined ? base / kd : undefined,
      results: c.results.length ? combine(c.results, "mean") : undefined,
      queries: c.queries.length ? Math.round(combine(c.queries, "mean")) : undefined,
      runs: c.runs,
    });
  }
  const qOrder = new Map(view.queries.map((q, i) => [q, i]));
  return bars.sort(
    (a, b) =>
      (qOrder.get(a.query) ?? 0) - (qOrder.get(b.query) ?? 0) ||
      a.n - b.n ||
      view.dists.indexOf(a.dist) - view.dists.indexOf(b.dist),
  );
}

export interface KdDepthLine {
  query: string;
  label: string;
  points: { depth: number; pcl: number }[];
  sqt?: number;
  kd?: number;
}

// PCL's value against the depth of its octree, one line per ticked query, at the first size and distribution; the
// quadtree and the kd-tree are the same runs' values (shortcut on), flat reference lines.
export function kdDepthSeries(sources: Source[], set: string, view: KdView): KdDepthLine[] {
  const v = { ...view, ns: view.ns.slice(0, 1), dists: view.dists.slice(0, 1) };
  const runs = kdRuns(sources).filter((m) => inView(m, set, v));
  const how = view.aggregate;
  const by = new Map<string, { label: string; pcl: { depth: number; xs: number[] }[]; sqt: number[]; kd: number[] }>();
  for (const { run } of runs) {
    const depth = depthOf(run);
    for (const { id, side, row: r } of pickRows(run)) {
      if (!view.queries.includes(id)) continue;
      const q = by.get(id) ?? { label: queryLabel(r.group, r.what), pcl: [], sqt: [], kd: [] };
      by.set(id, q);
      const x = metricOf(r, view.metric);
      if (x === null || x === undefined) continue;
      if (side === "pcl") {
        const p =
          q.pcl.find((e) => e.depth === depth) ?? (q.pcl[q.pcl.push({ depth, xs: [] }) - 1] as (typeof q.pcl)[0]);
        p.xs.push(x);
      } else if (side === "sqt" && shortcutOf(run)) q.sqt.push(x);
      else if (side === "kd") q.kd.push(x);
    }
  }
  const out: KdDepthLine[] = [];
  for (const [query, q] of by) {
    if (!q.pcl.length) continue;
    out.push({
      query,
      label: q.label,
      points: q.pcl.map((p) => ({ depth: p.depth, pcl: combine(p.xs, how) })).sort((a, b) => a.depth - b.depth),
      sqt: q.sqt.length ? combine(q.sqt, how) : undefined,
      kd: q.kd.length ? combine(q.kd, how) : undefined,
    });
  }
  const qOrder = new Map(view.queries.map((q, i) => [q, i]));
  return out.sort((a, b) => (qOrder.get(a.query) ?? 0) - (qOrder.get(b.query) ?? 0));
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
  deadThreshold?: number; // set for the tombstone tree's lines: it rebuilds when this fraction of its leaves is dead; negative = never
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
      const id = `${r.dead_threshold ?? ""}|${r.rebuild_every}|${r.updates_per_query}`;
      acc.set(id, [...(acc.get(id) ?? []), r]);
    }
  }
  const mean = (rows: MixedRow[], f: (r: MixedRow) => number) => rows.reduce((a, r) => a + f(r), 0) / rows.length;
  const byPolicy = new Map<string, MixedSeries>();
  for (const [id, rows] of acc) {
    const [dead, every, u] = id.split("|").map((x) => (x === "" ? undefined : Number(x))) as [
      number | undefined,
      number,
      number,
    ];
    const policy = `${dead ?? ""}|${every}`;
    const s = byPolicy.get(policy) ?? { rebuildEvery: every, deadThreshold: dead, points: [] };
    s.points.push({
      updatesPerQuery: u,
      ns: mean(rows, (r) => r.ns_per_round),
      query: mean(rows, (r) => r.query_ns),
      rebuild: mean(rows, (r) => r.rebuild_ns_per_round),
      results: mean(rows, (r) => r.results_per_query),
    });
    byPolicy.set(policy, s);
  }
  // the tower32 lines by rebuild period, then the tombstone lines by threshold (never last)
  const rank = (s: MixedSeries) => (s.deadThreshold === undefined ? 0 : 1e9);
  const dead = (s: MixedSeries) => (s.deadThreshold === undefined ? 0 : s.deadThreshold < 0 ? 1e6 : s.deadThreshold);
  const out = [...byPolicy.values()].sort(
    (a, b) => rank(a) - rank(b) || dead(a) - dead(b) || a.rebuildEvery - b.rebuildEvery,
  );
  for (const s of out) s.points.sort((a, b) => a.updatesPerQuery - b.updatesPerQuery);
  return out;
}

// A time in ns as the chart's axis and labels write it: "450 ns", "1.9 µs", "1.2 ms", "3 s".
export function fmtNs(ns: number): string {
  const [v, unit] =
    ns >= 1e9 ? [ns / 1e9, "s"] : ns >= 1e6 ? [ns / 1e6, "ms"] : ns >= 1e3 ? [ns / 1e3, "µs"] : [ns, "ns"];
  return `${v >= 100 ? v.toFixed(0) : +v.toPrecision(2)} ${unit}`;
}

// The powers of ten that cover the times, one below the smallest and one above the largest: the ticks and the domain
// of the log axis.
export function decadeTicks(times: number[]): number[] {
  const t = times.filter((x) => x > 0);
  if (!t.length) return [1, 10];
  const lo = Math.floor(Math.log10(Math.min(...t)));
  const hi = Math.ceil(Math.log10(Math.max(...t)));
  return Array.from({ length: Math.max(1, hi - lo) + 1 }, (_, i) => 10 ** (lo + i));
}
