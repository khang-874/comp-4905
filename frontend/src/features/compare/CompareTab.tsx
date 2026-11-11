// Variants side by side: one metric per operation, where the misses are, and how a layout holds up under updates.

import { useEffect, useMemo, useState } from "react";
import { Choice } from "@/components/Field";
import { Note } from "@/components/StatTable";
import { allMetrics } from "@/features/curves/metrics";
import { fmtN } from "@/lib/format";
import { useResults } from "@/state/results";
import { BreakdownPanel } from "./BreakdownPanel";
import { ChurnPanel } from "./ChurnPanel";
import { choices, compare } from "./compare";
import { KdPanel } from "./KdPanel";
import { MixedPanel } from "./MixedPanel";
import { VariantBars } from "./VariantBars";

const DEFAULT_METRIC = "Simulated L1 misses / operation (machine model)";

const pick = <T,>(wanted: T | undefined, options: T[], fallback: T | undefined): T | undefined =>
  wanted !== undefined && options.includes(wanted) ? wanted : fallback;

// `active` is false while the tab is hidden: the charts cannot measure themselves then, so they are left out.
export function CompareTab({ active }: { active: boolean }) {
  const sources = useResults((s) => s.sources);
  const load = useResults((s) => s.load);
  useEffect(() => void load(), [load]);

  const options = useMemo(() => choices(sources), [sources]);
  const metrics = useMemo(() => allMetrics(sources), [sources]);
  const [want, setWant] = useState<{ n?: number; dist?: string; alloc?: string; metric?: string }>({});
  const n = pick(want.n, options.ns, options.ns[options.ns.length - 1]);
  const dist = pick(want.dist, options.dists, options.dists[0]);
  const alloc = pick(want.alloc, options.allocs, options.allocs.includes("arena") ? "arena" : options.allocs[0]);
  const metric = pick(want.metric, metrics, metrics.includes(DEFAULT_METRIC) ? DEFAULT_METRIC : metrics[0]);
  const where = useMemo(
    () => (n !== undefined && dist !== undefined && alloc !== undefined ? { n, dist, alloc } : undefined),
    [n, dist, alloc],
  );
  const data = useMemo(() => (where && metric ? compare(sources, metric, where) : undefined), [sources, metric, where]);

  return (
    <div className="h-full overflow-y-auto">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-md border bg-card px-3 py-2.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          points
          <Choice
            value={String(n ?? "")}
            onChange={(v) => setWant((w) => ({ ...w, n: Number(v) }))}
            options={options.ns.map((x) => [String(x), fmtN(x)] as [string, string])}
            className="w-24"
          />
        </span>
        <span className="inline-flex items-center gap-1.5">
          distribution
          <Choice
            value={dist ?? ""}
            onChange={(v) => setWant((w) => ({ ...w, dist: v }))}
            options={options.dists}
            className="w-32"
          />
        </span>
        <span className="inline-flex items-center gap-1.5">
          node placement
          <Choice
            value={alloc ?? ""}
            onChange={(v) => setWant((w) => ({ ...w, alloc: v }))}
            options={options.allocs}
            className="w-28"
          />
        </span>
        <span className="inline-flex min-w-0 items-center gap-1.5">
          metric
          <Choice
            value={metric ?? ""}
            onChange={(v) => setWant((w) => ({ ...w, metric: v }))}
            options={metrics}
            className="w-auto max-w-96"
          />
        </span>
      </div>
      {!where ? (
        <Note className="px-1">
          No results yet. Run a sweep on the Miss curves tab (tick several variants and operations), or put result files
          from `make bench` into results/.
        </Note>
      ) : (
        active && (
          <div className="mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(460px,1fr))] gap-2.5">
            <div className="col-span-full">
              <VariantBars data={data ?? { variants: [], rows: [] }} metric={metric ?? ""} />
            </div>
            <BreakdownPanel sources={sources} where={where} />
            <ChurnPanel sources={sources} where={where} />
            <KdPanel sources={sources} />
            <MixedPanel sources={sources} />
          </div>
        )
      )}
    </div>
  );
}
