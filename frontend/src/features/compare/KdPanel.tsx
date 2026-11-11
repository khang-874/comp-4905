// The skip quadtree against nanoflann's kd-tree: time per operation as a ratio, one bar per query.

import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, XAxis, YAxis } from "recharts";
import { Choice } from "@/components/Field";
import { Legend } from "@/components/Legend";
import { Note } from "@/components/StatTable";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { Source } from "@/features/curves/metrics";
import { GRID, INK_2, SERIES } from "@/lib/colors";
import { fmt, fmtN } from "@/lib/format";
import { useResults } from "@/state/results";
import { kdChoices, kdCompare } from "./kd";
import { KdRunner } from "./KdRunner";

const FASTER = SERIES[0];
const SLOWER = SERIES[1];
const TICKS = [-4, -3, -2, -1, 0, 1, 2, 3, 4]; // log2 of the ratio
const tickLabel = (v: number) => (v === 0 ? "1" : v > 0 ? `${2 ** v}×` : `1/${2 ** -v}`);

const pick = <T,>(wanted: T | undefined, options: T[]): T | undefined =>
  wanted !== undefined && options.includes(wanted) ? wanted : options[0];

export function KdPanel({ sources }: { sources: Source[] }) {
  const add = useResults((st) => st.add);
  const options = useMemo(() => kdChoices(sources), [sources]);
  const [want, setWant] = useState<{ n?: number; dist?: string; mode?: string; leaf?: number; set?: string }>({});
  const n = pick(want.n, options.ns.includes(100000) ? [100000, ...options.ns] : options.ns);
  const dist = pick(want.dist, options.dists);
  const queryMode = pick(
    want.mode,
    options.queryModes.includes("data") ? ["data", ...options.queryModes] : options.queryModes,
  );
  const leaf = pick(want.leaf, options.leaves.includes(20) ? [20, ...options.leaves] : options.leaves);
  const { cells, used, sets } = useMemo(
    () =>
      n !== undefined && dist && queryMode && leaf !== undefined
        ? kdCompare(sources, { n, dist, queryMode, leaf, set: want.set })
        : { cells: [], used: undefined, sets: [] },
    [sources, n, dist, queryMode, leaf, want.set],
  );
  const when = (iso: string) => iso.slice(0, 16).replace("T", " ");
  const data = cells.map((c) => ({ ...c, x: Math.log2(Math.min(16, Math.max(1 / 16, c.ratio))) }));
  const config: ChartConfig = { x: { label: "time ratio" } };
  const tick = { fontSize: 11, fill: INK_2 };

  return (
    <div className="rounded-md border bg-card px-3 py-2.5">
      <h2 className="text-sm font-bold">Against a kd-tree (nanoflann)</h2>
      <div className="mt-1" />
      <KdRunner onResult={add} onRan={(n, leaf) => setWant((w) => ({ ...w, n, leaf }))} />
      {!cells.length ? (
        <Note>
          No kd-tree comparison in the result files yet. Press “Run comparison” above, or run{" "}
          <code>sqt_bench --mode kd --variant tower32 --alloc arena</code>.
        </Note>
      ) : (
        <>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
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
              queries
              <Choice
                value={queryMode ?? ""}
                onChange={(v) => setWant((w) => ({ ...w, mode: v }))}
                options={options.queryModes.map(
                  (m) => [m, m === "data" ? "at stored points" : "at random points"] as [string, string],
                )}
                className="w-40"
              />
            </span>
            <span className="inline-flex items-center gap-1.5">
              kd-tree leaf size
              <Choice
                value={String(leaf ?? "")}
                onChange={(v) => setWant((w) => ({ ...w, leaf: Number(v) }))}
                options={options.leaves.map((l) => [String(l), String(l)] as [string, string])}
                className="w-20"
              />
            </span>
          </div>
          {used && (
            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              result set
              <Choice
                value={used.set}
                onChange={(v) => setWant((w) => ({ ...w, set: v }))}
                options={sets.map(
                  (x, i) =>
                    [
                      x.set,
                      `${x.set} · ${when(x.created)} · ${x.seeds.length === 1 ? `seed ${x.seeds[0]}` : `seeds ${x.seeds.join(", ")}`}${i === 0 ? " (newest)" : ""}`,
                    ] as [string, string],
                )}
                className="w-auto max-w-full"
              />
              {used.seeds.length > 1 ? "seeds are averaged" : ""}
            </div>
          )}
          <div className="mt-0.5 mb-1 text-xs text-muted-foreground">
            Time of the skip quadtree (tower32, built in one pass, exact answers) divided by the kd-tree’s, from the
            same queries on the same points. Left of 1 the quadtree is faster. The kd-tree is nanoflann as shipped, only
            its leaf size is tuned. Bars are cut at 16×.
          </div>
          <ChartContainer
            config={config}
            className="aspect-auto w-full"
            style={{ height: 34 + data.length * 20 }}
            aria-label="Time ratio per query"
          >
            <BarChart
              data={data}
              layout="vertical"
              margin={{ left: 0, right: 16, top: 4, bottom: 4 }}
              barCategoryGap={3}
            >
              <CartesianGrid horizontal={false} stroke={GRID} />
              <XAxis
                type="number"
                domain={[-4, 4]}
                ticks={TICKS}
                tickFormatter={tickLabel}
                tick={tick}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                type="category"
                dataKey="what"
                width={170}
                tick={tick}
                tickLine={false}
                axisLine={false}
                interval={0}
              />
              <ReferenceLine x={0} stroke={INK_2} />
              <ChartTooltip
                isAnimationActive={false}
                cursor={{ fill: GRID, opacity: 0.4 }}
                content={
                  <ChartTooltipContent
                    hideIndicator
                    labelFormatter={(_, p) => p?.[0]?.payload?.what}
                    formatter={(_, __, item) => {
                      const c = item.payload as (typeof data)[number];
                      return (
                        <div className="grid gap-0.5 tabular-nums">
                          <div>
                            quadtree <b>{fmt(c.sqt)}</b> ns, kd-tree <b>{fmt(c.kd)}</b> ns
                          </div>
                          <div>
                            ratio <b>{c.ratio.toFixed(2)}</b>
                            {c.results !== undefined && <> · {fmt(c.results)} results</>}
                            {c.runs > 1 && <> · mean of {c.runs} runs</>}
                          </div>
                        </div>
                      );
                    }}
                  />
                }
              />
              <Bar dataKey="x" isAnimationActive={false} barSize={14}>
                {data.map((c) => (
                  <Cell key={`${c.group}|${c.what}`} fill={c.ratio < 1 ? FASTER : SLOWER} />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>
          <Legend
            className="pt-1"
            items={[
              { color: FASTER, label: "quadtree faster" },
              { color: SLOWER, label: "kd-tree faster" },
            ]}
          />
        </>
      )}
    </div>
  );
}
