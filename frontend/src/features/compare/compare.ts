// Turns result sets into the tables the Compare tab draws. Plain functions, no React.

import type { Breakdown, ChurnPoint, Run } from "@/api/client";
import { metricsOf, type Source } from "@/features/curves/metrics";
import { SERIES } from "@/lib/colors";

export const OPERATIONS = ["locate", "insert", "erase", "range", "range_ball", "range_critical", "nn"];
export const VARIANTS = ["baseline", "compact", "compact32", "tower32"];

// A variant keeps its colour across every chart, whatever else is shown.
export function variantColor(variant: string): string {
  const i = VARIANTS.indexOf(variant);
  return SERIES[i >= 0 ? i : (VARIANTS.length + variant.length) % SERIES.length];
}

export const variantOf = (r: Run) => r.config.variant ?? "baseline";

function ordered(names: Iterable<string>, known: string[]): string[] {
  const set = new Set(names);
  return [...known.filter((k) => set.has(k)), ...[...set].filter((k) => !known.includes(k)).sort()];
}

const shownRuns = (sources: Source[]): Run[] => sources.filter((s) => s.shown).flatMap((s) => s.doc.runs);

export interface Choices {
  ns: number[];
  dists: string[];
  allocs: string[];
}

// What the shown runs offer to compare at.
export function choices(sources: Source[]): Choices {
  const runs = shownRuns(sources);
  return {
    ns: [...new Set(runs.map((r) => r.config.n))].sort((a, b) => a - b),
    dists: [...new Set(runs.map((r) => r.config.dist))].sort(),
    allocs: [...new Set(runs.map((r) => r.config.alloc))].sort(),
  };
}

export interface Where {
  n: number;
  dist: string;
  alloc: string;
}

const matches = (r: Run, w: Where) => r.config.n === w.n && r.config.dist === w.dist && r.config.alloc === w.alloc;

export interface CompareData {
  variants: string[];
  rows: { op: string; values: Map<string, number> }[];
}

// One metric for every operation and variant at one n, distribution and node placement. When the same cell is in
// several result sets the first (newest) one wins; runs of one set that differ only in seed are averaged.
export function compare(sources: Source[], metric: string, where: Where): CompareData {
  const cells = new Map<string, Map<string, number>>(); // op -> variant -> value
  const seen = new Map<string, string>(); // "op|variant" -> the result set that supplied it
  const sums = new Map<string, { sum: number; count: number }>();
  for (const src of sources.filter((s) => s.shown)) {
    for (const run of src.doc.runs) {
      if (!matches(run, where)) continue;
      const v = metricsOf(run).get(metric);
      if (v === undefined) continue;
      const id = `${run.config.op}|${variantOf(run)}`;
      if (seen.has(id) && seen.get(id) !== src.name) continue;
      seen.set(id, src.name);
      const acc = sums.get(id) ?? { sum: 0, count: 0 };
      sums.set(id, { sum: acc.sum + v, count: acc.count + 1 });
    }
  }
  for (const [id, { sum, count }] of sums) {
    const [op, variant] = id.split("|");
    const byVariant = cells.get(op) ?? new Map<string, number>();
    byVariant.set(variant, sum / count);
    cells.set(op, byVariant);
  }
  const variants = ordered(
    [...cells.values()].flatMap((m) => [...m.keys()]),
    VARIANTS,
  );
  return { variants, rows: ordered(cells.keys(), OPERATIONS).map((op) => ({ op, values: cells.get(op)! })) };
}

// How much smaller `value` is than `base`, in percent (positive = better). Undefined when either is missing.
export function reduction(base: number | undefined, value: number | undefined): number | undefined {
  if (base === undefined || value === undefined || base === 0) return undefined;
  return (1 - value / base) * 100;
}

// The operations that have a breakdown at this n, distribution and node placement.
export function breakdownOps(sources: Source[], where: Where): string[] {
  return ordered(
    shownRuns(sources)
      .filter((r) => matches(r, where) && r.breakdown)
      .map((r) => r.config.op),
    OPERATIONS,
  );
}

export interface LevelRow {
  level: number;
  values: Map<string, number>;
}

// Per skip level, the misses of one cache level (index into cache_levels), for each variant that has a breakdown.
export function breakdownByLevel(
  sources: Source[],
  where: Where & { op: string },
  cacheLevel: number,
): { variants: string[]; rows: LevelRow[]; cacheLevels: string[] } {
  const found = new Map<string, Breakdown>();
  for (const run of shownRuns(sources)) {
    if (!matches(run, where) || run.config.op !== where.op || !run.breakdown) continue;
    if (!found.has(variantOf(run))) found.set(variantOf(run), run.breakdown);
  }
  const variants = ordered(found.keys(), VARIANTS);
  const levels = new Set<number>();
  for (const b of found.values()) for (const r of b.by_skip_level) levels.add(r.level);
  const rows = [...levels]
    .sort((a, b) => a - b)
    .map((level) => {
      const values = new Map<string, number>();
      for (const [variant, b] of found) {
        const row = b.by_skip_level.find((r) => r.level === level);
        if (row && cacheLevel < row.misses.length) values.set(variant, row.misses[cacheLevel]);
      }
      return { level, values };
    });
  const cacheLevels = [...found.values()][0]?.cache_levels ?? [];
  return { variants, rows, cacheLevels };
}

// Totals by node kind, per variant, for the same cache level.
export function breakdownByKind(
  sources: Source[],
  where: Where & { op: string },
  cacheLevel: number,
): { variant: string; internal: number; leaf: number; total: number; distinctBlocks: number }[] {
  const out = new Map<string, Breakdown>();
  for (const run of shownRuns(sources)) {
    if (!matches(run, where) || run.config.op !== where.op || !run.breakdown) continue;
    if (!out.has(variantOf(run))) out.set(variantOf(run), run.breakdown);
  }
  return ordered(out.keys(), VARIANTS).map((variant) => {
    const b = out.get(variant)!;
    return {
      variant,
      internal: b.by_kind.internal.misses[cacheLevel] ?? NaN,
      leaf: b.by_kind.leaf.misses[cacheLevel] ?? NaN,
      total: b.total.misses[cacheLevel] ?? NaN,
      distinctBlocks: b.distinct_blocks,
    };
  });
}

export interface ChurnSeries {
  label: string;
  relayout: boolean;
  points: { x: number; v: number }[];
}

// Locate misses (machine model, one cache level) against the number of updates as a share of n. A relayout point is
// its own one-point series, so the chart shows the layout recovering.
export function churnSeries(
  sources: Source[],
  where: Where,
  cacheLevel: number,
): { series: ChurnSeries[]; relayoutMs: Map<string, number>; cacheLevels: string[] } {
  const found = new Map<string, ChurnPoint[]>();
  for (const run of shownRuns(sources)) {
    if (!matches(run, where) || run.config.op !== "locate" || !run.churn) continue;
    if (!found.has(variantOf(run))) found.set(variantOf(run), run.churn.points);
  }
  const lines: ChurnSeries[] = [];
  const recovered: ChurnSeries[] = [];
  const relayoutMs = new Map<string, number>();
  let cacheLevels: string[] = [];
  for (const variant of ordered(found.keys(), VARIANTS)) {
    const line: ChurnSeries = { label: variant, relayout: false, points: [] };
    for (const pt of found.get(variant)!) {
      const model = pt.models.find((m) => m.name === "machine") ?? pt.models[0];
      if (!model || cacheLevel >= model.miss_per_op.length) continue;
      if (!cacheLevels.length) cacheLevels = model.levels.map((l) => l.name);
      const v = model.miss_per_op[cacheLevel];
      if (pt.relayout) {
        recovered.push({ label: `${variant} after a relayout`, relayout: true, points: [{ x: pt.fraction, v }] });
        if (pt.relayout_ms !== undefined) relayoutMs.set(variant, pt.relayout_ms);
      } else {
        line.points.push({ x: pt.fraction, v });
      }
    }
    lines.push(line);
  }
  // Lines first, relayout points after, each group in variant order.
  return { series: [...lines, ...recovered], relayoutMs, cacheLevels };
}
