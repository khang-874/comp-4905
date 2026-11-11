// Turns result documents into chart series.

import type { ResultDoc, Run } from "@/api/client";

export interface Source {
  name: string;
  doc: ResultDoc;
  shown: boolean;
}

// One point of a line: the mean of `count` runs, with their sample standard deviation when there are at least two.
export interface Point {
  n: number;
  v: number;
  sd?: number;
  count: number;
}

export interface Series {
  label: string;
  points: Point[];
}

// Mean and sample standard deviation (undefined for a single value).
export function summarize(xs: number[]): { mean: number; sd?: number } {
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  if (xs.length < 2) return { mean };
  return { mean, sd: Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (xs.length - 1)) };
}

// Every metric a run can carry, as label -> value.
export function metricsOf(run: Run): Map<string, number> {
  const m = new Map<string, number>();
  for (const model of run.sim?.models ?? []) {
    model.levels.forEach((l, i) => {
      const name =
        model.name === "machine"
          ? `Simulated ${l.name} misses / operation (machine model)`
          : `Simulated misses / operation (${model.name})`;
      m.set(name, model.miss_per_op[i]);
    });
    if (model.name === "machine") m.set("Node-field accesses / operation", model.access_per_op);
  }
  if (run.hw) {
    m.set("Measured time / operation (ns)", run.hw.ns_per_op);
    for (const [name, c] of Object.entries(run.hw.counters)) if (c) m.set(`Measured ${name} / operation`, c.per_op);
  }
  if (run.sim) m.set("Level-0 mean depth", run.sim.tree.mean_depth0);
  return m;
}

// What to leave out of the charts, per run setting. A value not listed is shown, so settings that
// appear later (a new sweep with another variant) are shown without being asked for.
export const DIMENSIONS = ["variant", "op", "dist", "alloc"] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export type Excluded = Record<Dimension, string[]>;
export const NOTHING_EXCLUDED: Excluded = { variant: [], op: [], dist: [], alloc: [] };

const settingOf = (r: Run, d: Dimension): string => (d === "variant" ? (r.config.variant ?? "baseline") : r.config[d]);

function passes(r: Run, excluded: Excluded): boolean {
  return DIMENSIONS.every((d) => !excluded[d].includes(settingOf(r, d)));
}

// The same result sets with the runs of unticked settings left out, for the views that draw one size at a time.
export function filterSources(sources: Source[], excluded: Excluded): Source[] {
  return sources.map((s) => ({ ...s, doc: { ...s.doc, runs: s.doc.runs.filter((r) => passes(r, excluded)) } }));
}

// The values each setting takes in the ticked result sets, sorted.
export function facets(sources: Source[]): Record<Dimension, string[]> {
  const out = { variant: new Set<string>(), op: new Set<string>(), dist: new Set<string>(), alloc: new Set<string>() };
  for (const s of sources)
    if (s.shown) for (const r of s.doc.runs) for (const d of DIMENSIONS) out[d].add(settingOf(r, d));
  return Object.fromEntries(DIMENSIONS.map((d) => [d, Array.from(out[d]).sort()])) as Record<Dimension, string[]>;
}

// One series per result set and configuration, so two sweeps with the same settings are two lines.
// The set's name goes in the label only when two sets would otherwise share one.
export function collect(sources: Source[], metric: string, excluded: Excluded = NOTHING_EXCLUDED): Series[] {
  const shown = sources.filter((s) => s.shown);
  const hosts = new Set(shown.map((s) => s.doc.machine.host));
  // The variant is named in the label only when it tells runs apart or is not the baseline.
  const variants = new Set(shown.flatMap((s) => s.doc.runs.map((r) => r.config.variant ?? "baseline")));
  const showVariant = variants.size > 1 || !variants.has("baseline");
  const byKey = new Map<string, { base: string; src: Source; values: Map<number, number[]> }>();
  for (const src of shown) {
    for (const run of src.doc.runs) {
      if (!passes(run, excluded)) continue;
      const v = metricsOf(run).get(metric);
      if (v === undefined) continue;
      const c = run.config;
      const parts = [c.dist, c.alloc, c.op];
      if (showVariant) parts.unshift(c.variant ?? "baseline");
      if (hosts.size > 1) parts.unshift(src.doc.machine.host);
      if (src.doc.label) parts.push(src.doc.label);
      const base = parts.join(" · ");
      const key = `${src.name}\u0000${base}`;
      if (!byKey.has(key)) byKey.set(key, { base, src, values: new Map() });
      // Runs that differ only in seed land on the same n and are averaged.
      const at = byKey.get(key)!.values;
      at.set(c.n, [...(at.get(c.n) ?? []), v]);
    }
  }
  const all = Array.from(byKey.values());
  const setsPerLabel = new Map<string, Set<string>>();
  for (const s of all) setsPerLabel.set(s.base, (setsPerLabel.get(s.base) ?? new Set()).add(s.src.name));
  return all.map((s) => {
    const clash = (setsPerLabel.get(s.base)?.size ?? 0) > 1;
    return {
      label: clash ? `${s.base} · ${s.src.name}` : s.base,
      points: [...s.values]
        .map(([n, xs]) => ({ n, v: summarize(xs).mean, sd: summarize(xs).sd, count: xs.length }))
        .sort((a, b) => a.n - b.n),
    };
  });
}

export function allMetrics(sources: Source[]): string[] {
  const set = new Set<string>();
  for (const s of sources) if (s.shown) for (const r of s.doc.runs) for (const k of metricsOf(r).keys()) set.add(k);
  return Array.from(set).sort();
}
