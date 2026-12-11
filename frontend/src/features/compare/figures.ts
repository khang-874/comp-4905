// Pure functions behind the paper-figure views of the Compare variants tab. No React.
// Every function reads only the runs of shown result sets, and only locate runs (the figures are about locate);
// the means are over the runs (seeds) found for that variant and size.

import type { Breakdown, Run } from "@/api/client";
import type { Source } from "@/features/curves/metrics";
import { variantOf } from "./compare";

const locateRuns = (sources: Source[]): Run[] =>
  sources.filter((s) => s.shown).flatMap((s) => s.doc.runs.filter((r) => r.config.op === "locate"));

const mean = (xs: number[]): number | undefined => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);

// A mean that needs a value from every run: one run without it makes the whole number unknown.
function meanAll(runs: Run[], pick: (r: Run) => number | undefined): number | undefined {
  if (!runs.length) return undefined;
  const xs: number[] = [];
  for (const r of runs) {
    const v = pick(r);
    if (v === undefined || v === null || !Number.isFinite(v)) return undefined;
    xs.push(v);
  }
  return mean(xs);
}

function machineMisses(r: Run, which: "L1" | "last"): number | undefined {
  const m = r.sim?.models.find((x) => x.name === "machine");
  if (!m || !m.levels.length) return undefined;
  const i = which === "L1" ? m.levels.findIndex((l) => l.name === "L1") : m.levels.length - 1;
  return i >= 0 ? m.miss_per_op[i] : undefined;
}

// Simulated misses per operation of the machine model ("last" = the last level of the run's own model), per size.
export function sizeBars(
  sources: Source[],
  metric: "L1" | "last",
  variants: string[],
  ns: number[],
): { n: number; values: Record<string, number | undefined> }[] {
  const runs = locateRuns(sources);
  return ns.map((n) => ({
    n,
    values: Object.fromEntries(
      variants.map((v) => [
        v,
        meanAll(
          runs.filter((r) => r.config.n === n && variantOf(r) === v),
          (r) => machineMisses(r, metric),
        ),
      ]),
    ),
  }));
}

const breakdownOf = (runs: Run[], variant: string, n: number): Breakdown | undefined =>
  runs.find((r) => r.config.n === n && variantOf(r) === variant && r.breakdown)?.breakdown;

// Distinct nodes read and blocks touched by one locate. Undefined fields for a run without them (older files).
export function oneLocate(
  sources: Source[],
  variants: string[],
  n: number,
): { variant: string; nodes?: number; blocks?: number }[] {
  const runs = locateRuns(sources);
  return variants.map((variant) => {
    const b = breakdownOf(runs, variant, n);
    return { variant, nodes: b?.distinct_nodes ?? undefined, blocks: b?.distinct_blocks ?? undefined };
  });
}

// Misses per operation on each skip level at the named cache level. The breakdown's misses are already per
// operation (the server divides by the counted operations), so they are read as they are.
export function perLevelLines(
  sources: Source[],
  variants: string[],
  n: number,
  cacheLevel: string,
): { level: number; values: Record<string, number | undefined> }[] {
  const runs = locateRuns(sources);
  const found = new Map(variants.map((v) => [v, breakdownOf(runs, v, n)]));
  const levels = new Set<number>();
  for (const b of found.values()) for (const r of b?.by_skip_level ?? []) levels.add(r.level);
  return [...levels]
    .sort((a, b) => a - b)
    .map((level) => ({
      level,
      values: Object.fromEntries(
        variants.map((v) => {
          const b = found.get(v);
          const i = b?.cache_levels?.indexOf(cacheLevel) ?? -1;
          const row = b?.by_skip_level.find((r) => r.level === level);
          return [v, row && i >= 0 ? row.misses[i] : undefined];
        }),
      ),
    }));
}

// The groups of the paper's fig:hardware, in order.
export const DEFAULT_GROUPS = ["uniform 100k", "uniform 1M", "GeoNames 1M", "taxi 1M"];

function groupOf(r: Run): string | undefined {
  const { dist, n, dataset } = r.config;
  if (dist === "uniform") return n === 100000 ? "uniform 100k" : n === 1000000 ? "uniform 1M" : undefined;
  if (dist === "csv" && n === 1000000) {
    if (dataset?.startsWith("geonames")) return "GeoNames 1M";
    if (dataset?.startsWith("nyctaxi")) return "taxi 1M";
  }
  return undefined;
}

const percentLess = (v: number | undefined, base: number | undefined): number | undefined =>
  v === undefined || base === undefined || base === 0 ? undefined : 100 * (1 - v / base);

// Percent less than the baseline, per group, from the means over seeds. A group with no runs is kept, all
// undefined (the view says so); a counter missing or null in any run of either side gives undefined.
export function vsBaseline(
  sources: Source[],
  variant: string,
  baseline: string,
  groups: string[],
): { group: string; simL1?: number; hwL1?: number; time?: number }[] {
  const runs = locateRuns(sources);
  const picks: Record<"simL1" | "hwL1" | "time", (r: Run) => number | undefined> = {
    simL1: (r) => machineMisses(r, "L1"),
    hwL1: (r) => r.hw?.counters?.["L1d-load-misses"]?.per_op,
    time: (r) => r.hw?.ns_per_op,
  };
  return groups.map((group) => {
    const inGroup = runs.filter((r) => groupOf(r) === group);
    const mine = inGroup.filter((r) => variantOf(r) === variant);
    const base = inGroup.filter((r) => variantOf(r) === baseline);
    const f = (k: keyof typeof picks) => percentLess(meanAll(mine, picks[k]), meanAll(base, picks[k]));
    return { group, simL1: f("simL1"), hwL1: f("hwL1"), time: f("time") };
  });
}
