// Locate misses as the tree is updated: how fast a layout degrades, and what a relayout restores.

import { useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { Choice } from "@/components/Field";
import { Legend } from "@/components/Legend";
import { Note } from "@/components/StatTable";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { GRID, INK_2, SURFACE } from "@/lib/colors";
import { fmt } from "@/lib/format";
import type { Source } from "@/features/curves/metrics";
import { churnSeries, variantColor, type Where } from "./compare";

const key = (i: number) => `s${i}`;

export function ChurnPanel({ sources, where }: { sources: Source[]; where: Where }) {
  const [levelPick, setLevel] = useState(0);
  const { series, relayoutMs, cacheLevels } = churnSeries(sources, where, levelPick);
  const level = Math.min(levelPick, Math.max(cacheLevels.length - 1, 0));
  const color = (label: string) => variantColor(label.split(" ")[0]);

  const xs = Array.from(new Set(series.flatMap((s) => s.points.map((p) => p.x)))).sort((a, b) => a - b);
  const rows = xs.map((x) => {
    const row: Record<string, number> = { x };
    series.forEach((s, i) => {
      const p = s.points.find((p) => p.x === x);
      if (p) row[key(i)] = p.v;
    });
    return row;
  });
  const max = Math.max(...series.flatMap((s) => s.points.map((p) => p.v))) || 1;
  const config: ChartConfig = Object.fromEntries(
    series.map((s, i) => [key(i), { label: s.label, color: color(s.label) }]),
  );
  const tick = { fontSize: 11, fill: INK_2 };

  return (
    <div className="rounded-md border bg-card px-3 py-2.5">
      <h2 className="text-sm font-bold">Locate cost as the tree is updated</h2>
      {!series.length ? (
        <Note>
          No update measurements at this size. Run a sweep at this size with locate among the operations; older result
          files from `make bench` do not have them.
        </Note>
      ) : (
        <>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            misses of
            <Choice
              value={cacheLevels[level] ?? ""}
              onChange={(v) => setLevel(Math.max(cacheLevels.indexOf(v), 0))}
              options={cacheLevels}
              className="w-20"
            />
            machine model
          </div>
          <div className="mt-0.5 mb-1 text-xs text-muted-foreground">
            Updates are half erases of original points and half inserts of new ones, so the size stays the same; 2 on
            the axis has replaced every original point.
          </div>
          <ChartContainer
            config={config}
            className="aspect-auto h-[260px] w-full"
            aria-label="Locate misses after updates"
          >
            <LineChart data={rows} margin={{ left: 0, right: 16, top: 10, bottom: 14 }}>
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis
                dataKey="x"
                type="number"
                domain={[0, xs[xs.length - 1] || 1]}
                ticks={xs}
                tick={tick}
                tickLine={false}
                axisLine={false}
                label={{ value: "updates as a multiple of n", position: "insideBottom", offset: -8, ...tick }}
              />
              <YAxis domain={[0, max]} tick={tick} tickLine={false} axisLine={false} width={46} tickFormatter={fmt} />
              <ChartTooltip
                isAnimationActive={false}
                cursor={{ stroke: INK_2, strokeDasharray: "3 3" }}
                content={
                  <ChartTooltipContent
                    labelFormatter={(_, p) => `${p?.[0]?.payload?.x} n updates`}
                    formatter={(value, name, item) => (
                      <>
                        <span style={{ color: item.color }}>●</span>
                        <span className="text-muted-foreground">{config[String(name)]?.label ?? name}:</span>
                        <b className="ml-auto tabular-nums">{fmt(Number(value))}</b>
                      </>
                    )}
                  />
                }
              />
              {series.map((s, i) => (
                <Line
                  key={key(i)}
                  dataKey={key(i)}
                  stroke={color(s.label)}
                  strokeWidth={s.relayout ? 0 : 2}
                  strokeLinejoin="round"
                  dot={{
                    r: s.relayout ? 6 : 4,
                    fill: s.relayout ? SURFACE : color(s.label),
                    stroke: color(s.label),
                    strokeWidth: 2,
                    fillOpacity: 1,
                  }}
                  activeDot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ChartContainer>
          <Legend line className="pt-1" items={series.map((s) => ({ color: color(s.label), label: s.label }))} />
          {relayoutMs.size > 0 && (
            <Note>
              A relayout re-places every node and blocks all operations while it runs:{" "}
              {[...relayoutMs].map(([v, ms]) => `${v} took ${ms.toFixed(0)} ms`).join(", ")} on the server machine.
            </Note>
          )}
        </>
      )}
    </div>
  );
}
