// Turns result documents into chart series.

import type { ResultDoc, Run } from "@/api/client";

export interface Source {
  name: string;
  doc: ResultDoc;
  shown: boolean;
}

export interface Series {
  label: string;
  points: { n: number; v: number }[];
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

export function collect(sources: Source[], metric: string): Series[] {
  const shown = sources.filter((s) => s.shown);
  const hosts = new Set(shown.map((s) => s.doc.machine.host));
  // The variant is named in the label only when it tells runs apart or is not the baseline.
  const variants = new Set(shown.flatMap((s) => s.doc.runs.map((r) => r.config.variant ?? "baseline")));
  const showVariant = variants.size > 1 || !variants.has("baseline");
  const byKey = new Map<string, Series>();
  for (const src of shown) {
    for (const run of src.doc.runs) {
      const v = metricsOf(run).get(metric);
      if (v === undefined) continue;
      const c = run.config;
      const parts = [c.dist, c.alloc, c.op];
      if (showVariant) parts.unshift(c.variant ?? "baseline");
      if (hosts.size > 1) parts.unshift(src.doc.machine.host);
      if (src.doc.label) parts.push(src.doc.label);
      const label = parts.join(" · ");
      if (!byKey.has(label)) byKey.set(label, { label, points: [] });
      byKey.get(label)!.points.push({ n: c.n, v });
    }
  }
  const out = Array.from(byKey.values());
  out.forEach((s) => s.points.sort((a, b) => a.n - b.n));
  return out;
}

export function allMetrics(sources: Source[]): string[] {
  const set = new Set<string>();
  for (const s of sources) if (s.shown) for (const r of s.doc.runs) for (const k of metricsOf(r).keys()) set.add(k);
  return Array.from(set).sort();
}
