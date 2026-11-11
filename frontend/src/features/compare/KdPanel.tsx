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
import { kdCompare, kdEntries, type KdEntry } from "./kd";
import { KdRunner } from "./KdRunner";

const FASTER = SERIES[0];
const SLOWER = SERIES[1];
const TICKS = [-4, -3, -2, -1, 0, 1, 2, 3, 4]; // log2 of the ratio
const tickLabel = (v: number) => (v === 0 ? "1" : v > 0 ? `${2 ** v}×` : `1/${2 ** -v}`);

const when = (iso: string) => iso.slice(0, 16).replace("T", " ");
const describe = (e: KdEntry) =>
  [
    e.set,
    `${fmtN(e.n)} points`,
    e.dist,
    e.queryMode === "data" ? "queries at stored points" : "queries at random points",
    `leaf ${e.leaf}`,
    e.seeds.length === 1 ? `seed ${e.seeds[0]}` : `seeds ${e.seeds.join(", ")} (averaged)`,
    when(e.created),
  ].join(" · ");

export function KdPanel({ sources }: { sources: Source[] }) {
  const add = useResults((st) => st.add);
  const entries = useMemo(() => kdEntries(sources), [sources]);
  const [want, setWant] = useState<string | undefined>();
  const key = entries.some((e) => e.key === want) ? want : entries[0]?.key; // the newest unless one was picked
  const cells = useMemo(() => kdCompare(sources, key), [sources, key]);
  const data = cells.map((c) => ({ ...c, x: Math.log2(Math.min(16, Math.max(1 / 16, c.ratio))) }));
  const config: ChartConfig = { x: { label: "time ratio" } };
  const tick = { fontSize: 11, fill: INK_2 };

  return (
    <div className="rounded-md border bg-card px-3 py-2.5">
      <h2 className="text-sm font-bold">Against a kd-tree (nanoflann)</h2>
      <div className="mt-1" />
      <KdRunner onResult={add} onRan={setWant} />
      {!cells.length ? (
        <Note>
          No kd-tree comparison in the result files yet. Press “Run comparison” above, or run{" "}
          <code>sqt_bench --mode kd --variant tower32 --alloc arena</code>.
        </Note>
      ) : (
        <>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            result set
            <Choice
              value={key ?? ""}
              onChange={setWant}
              options={entries.map((e, i) => [e.key, describe(e) + (i === 0 ? " (newest)" : "")] as [string, string])}
              className="w-auto max-w-full"
            />
          </div>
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
