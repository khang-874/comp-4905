// The part of the Results page that looks at one size: variants side by side for the chosen metric, where the misses
// are, how a layout holds up under updates, and the comparison with a kd-tree. The sources are the ones the filters of
// the page leave; the kd-tree and update-workload panels read every result file.

import { useMemo, useState } from "react";
import { Choice } from "@/components/Field";
import { Note } from "@/components/StatTable";
import type { Source } from "@/features/curves/metrics";
import { fmtN } from "@/lib/format";
import { BreakdownPanel } from "./BreakdownPanel";
import { ChurnPanel } from "./ChurnPanel";
import { choices, compare } from "./compare";
import { KdPanel } from "./KdPanel";
import { MixedPanel } from "./MixedPanel";
import { VariantBars } from "./VariantBars";

const pick = <T,>(wanted: T | undefined, options: T[], fallback: T | undefined): T | undefined =>
  wanted !== undefined && options.includes(wanted) ? wanted : fallback;

// `sources` are the result sets after the page's filters; `all` is every result file, for the panels that ignore them.
// `active` is false while the tab is hidden: the charts cannot measure themselves then, so they are left out.
export function CompareSection(props: { sources: Source[]; all: Source[]; metric: string; active: boolean }) {
  const { sources, all, metric, active } = props;
  const options = useMemo(() => choices(sources), [sources]);
  const [want, setWant] = useState<{ n?: number; dist?: string; alloc?: string }>({});
  const n = pick(want.n, options.ns, options.ns[options.ns.length - 1]);
  const dist = pick(want.dist, options.dists, options.dists[0]);
  const alloc = pick(want.alloc, options.allocs, options.allocs.includes("arena") ? "arena" : options.allocs[0]);
  const where = useMemo(
    () => (n !== undefined && dist !== undefined && alloc !== undefined ? { n, dist, alloc } : undefined),
    [n, dist, alloc],
  );
  const data = useMemo(() => (where ? compare(sources, metric, where) : undefined), [sources, metric, where]);

  return (
    <section className="mt-5">
      <h2 className="px-1 text-sm font-bold">At one size</h2>
      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-md border bg-card px-3 py-2.5 text-xs text-muted-foreground">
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
        <span className="min-w-0 truncate">
          metric: <b className="font-semibold text-foreground">{metric}</b> (chosen above the chart)
        </span>
      </div>
      {!where ? (
        <Note className="px-1">
          No results at this size. Run a sweep above (tick several variants and operations), or tick a result set or
          setting, or put result files from `make bench` into results/.
        </Note>
      ) : (
        active && (
          <div className="mt-2.5 grid grid-cols-[repeat(auto-fit,minmax(460px,1fr))] gap-2.5">
            <div className="col-span-full">
              <VariantBars data={data ?? { variants: [], rows: [] }} metric={metric} />
            </div>
            <BreakdownPanel sources={sources} where={where} />
            <ChurnPanel sources={sources} where={where} />
            <KdPanel sources={all} />
            <MixedPanel sources={all} />
          </div>
        )
      )}
    </section>
  );
}
