// Updates mixed with dense range queries: what a round costs, and whether rebuilding the tree pays.

import { useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { Choice } from "@/components/Field";
import { Legend } from "@/components/Legend";
import { Note } from "@/components/StatTable";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { Source } from "@/features/curves/metrics";
import { GRID, INK_2, SERIES } from "@/lib/colors";
import { fmt } from "@/lib/format";
import { mixedChoices, mixedSeries, sizeLabel, type MixedSeries } from "./kd";

const key = (i: number) => `s${i}`;
const policy = (s: MixedSeries) =>
  s.deadThreshold !== undefined
    ? s.deadThreshold < 0
      ? "tombstone, never rebuild"
      : `tombstone, rebuild at ${fmt(100 * s.deadThreshold)}% dead`
    : s.rebuildEvery === 0
      ? "never rebuild"
      : `rebuild every ${fmt(s.rebuildEvery)} pairs`;

export function MixedPanel({ sources }: { sources: Source[] }) {
  const options = useMemo(() => mixedChoices(sources), [sources]);
  const [want, setWant] = useState<{ dist?: string; what?: string }>({});
  const dist =
    want.dist && options.dists.includes(want.dist)
      ? want.dist
      : options.dists.includes("nested")
        ? "nested"
        : options.dists[0];
  const what = want.what && options.whats.includes(want.what) ? want.what : options.whats[options.whats.length - 1];
  const series = useMemo(() => (dist && what ? mixedSeries(sources, { dist, what }) : []), [sources, dist, what]);
  const us = Array.from(new Set(series.flatMap((s) => s.points.map((p) => p.updatesPerQuery)))).sort((a, b) => a - b);
  const rows = us.map((u) => {
    const row: Record<string, number> = { u };
    series.forEach((s, i) => {
      const p = s.points.find((p) => p.updatesPerQuery === u);
      if (p) row[key(i)] = p.ns / 1000;
    });
    return row;
  });
  const color = (i: number) => SERIES[i % SERIES.length];
  const config: ChartConfig = Object.fromEntries(series.map((s, i) => [key(i), { label: policy(s), color: color(i) }]));
  const tick = { fontSize: 11, fill: INK_2 };

  return (
    <div>
      <h2 className="sr-only">Updates and range queries, and when a rebuild pays</h2>
      {!series.length ? (
        <Note>
          No mixed workload in the result files. Run <code>sqt_bench --mode mixed --variant tower32 --alloc arena</code>
          .
        </Note>
      ) : (
        <>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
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
              query
              <Choice
                value={what ?? ""}
                onChange={(v) => setWant((w) => ({ ...w, what: v }))}
                options={options.whats.map((w) => [w, sizeLabel(w)] as [string, string])}
                className="w-40"
              />
            </span>
          </div>
          <div className="mt-0.5 mb-1 text-xs text-muted-foreground">
            A round is some erase-insert pairs followed by one box query that lists its points. Time per round, with the
            rebuilds included. The sorted points that answer a whole cell survive updates until there are more than n/64
            of them; a rebuild makes them again but costs about as much as the build.
          </div>
          <ChartContainer config={config} className="aspect-auto h-[260px] w-full" aria-label="Time per round">
            <LineChart data={rows} margin={{ left: 0, right: 16, top: 10, bottom: 14 }}>
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis
                dataKey="u"
                type="category"
                tick={tick}
                tickLine={false}
                axisLine={false}
                label={{ value: "erase-insert pairs per query", position: "insideBottom", offset: -8, ...tick }}
              />
              <YAxis
                scale="log"
                domain={["auto", "auto"]}
                tick={tick}
                tickLine={false}
                axisLine={false}
                width={52}
                tickFormatter={(v) => `${fmt(v)} µs`}
              />
              <ChartTooltip
                isAnimationActive={false}
                cursor={{ stroke: INK_2, strokeDasharray: "3 3" }}
                content={
                  <ChartTooltipContent
                    labelFormatter={(_, p) => `${p?.[0]?.payload?.u} pairs per query`}
                    formatter={(value, name, item) => (
                      <>
                        <span style={{ color: item.color }}>●</span>
                        <span className="text-muted-foreground">{config[String(name)]?.label ?? name}:</span>
                        <b className="ml-auto tabular-nums">{fmt(Number(value))} µs</b>
                      </>
                    )}
                  />
                }
              />
              {series.map((_, i) => (
                <Line
                  key={key(i)}
                  dataKey={key(i)}
                  stroke={color(i)}
                  strokeWidth={2}
                  dot={{ r: 4, fill: color(i), stroke: color(i), fillOpacity: 1 }}
                  activeDot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ChartContainer>
          <Legend line className="pt-1" items={series.map((s, i) => ({ color: color(i), label: policy(s) }))} />
        </>
      )}
    </div>
  );
}
