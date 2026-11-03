// One metric against the number of points, one line per configuration.

import { useMemo } from "react";
import { CartesianGrid, ErrorBar, Line, LineChart, XAxis, YAxis } from "recharts";
import { Choice } from "@/components/Field";
import { Legend } from "@/components/Legend";
import { Note } from "@/components/StatTable";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { GRID, INK_2, SERIES, SURFACE } from "@/lib/colors";
import { fmt, fmtN } from "@/lib/format";
import { collect, type Excluded, type Source } from "./metrics";

const MAX_SERIES = SERIES.length;
const key = (i: number) => `s${i}`;
const errKey = (i: number) => `e${i}`;

const withSd = (v: number, sd?: number) => (sd === undefined ? fmt(v) : `${fmt(v)} ± ${fmt(sd)}`);

export function MetricChart(props: {
  sources: Source[];
  excluded: Excluded;
  metrics: string[];
  metric: string;
  onMetric(metric: string): void;
}) {
  const { sources, excluded, metrics, metric } = props;
  const all = useMemo(() => collect(sources, metric, excluded), [sources, metric, excluded]);
  const series = all.slice(0, MAX_SERIES);
  const options: (string | [string, string])[] = metrics.includes(metric)
    ? metrics
    : [...metrics, [metric, `${metric} (no data)`]];

  const ns = Array.from(new Set(series.flatMap((s) => s.points.map((p) => p.n)))).sort((a, b) => a - b);
  const max = Math.max(...series.flatMap((s) => s.points.map((p) => p.v + (p.sd ?? 0)))) || 1;
  const seeds = Math.max(0, ...series.flatMap((s) => s.points.map((p) => (p.sd === undefined ? 0 : p.count))));
  const rows = ns.map((n) => {
    const row: Record<string, number> = { n };
    series.forEach((s, i) => {
      const p = s.points.find((p) => p.n === n);
      if (p) {
        row[key(i)] = p.v;
        if (p.sd !== undefined) row[errKey(i)] = p.sd;
      }
    });
    return row;
  });
  const config: ChartConfig = Object.fromEntries(series.map((s, i) => [key(i), { label: s.label, color: SERIES[i] }]));
  // Label at most ~8 x positions so they never collide.
  const every = Math.ceil(ns.length / 8);
  const xTicks = ns.filter((_, i) => i % every === 0 || i === ns.length - 1);
  const tick = { fontSize: 11, fill: INK_2 };

  return (
    <div className="rounded-md border bg-card px-3 py-2.5">
      <Choice value={metric} onChange={props.onMetric} options={options} className="w-auto max-w-full font-semibold" />
      <div className="mt-0.5 mb-1 text-xs text-muted-foreground">
        On the log x-axis, a straight line means growth proportional to log n.
      </div>
      {!series.length ? (
        <Note>No data for this metric yet. Run a sweep, or tick a result set or setting above.</Note>
      ) : (
        <>
          <ChartContainer
            config={config}
            className="aspect-auto h-[300px] w-full"
            aria-label={`${metric} against number of points`}
          >
            <LineChart data={rows} margin={{ left: 0, right: 16, top: 10, bottom: 14 }}>
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis
                dataKey="n"
                type="number"
                scale="log"
                domain={ns.length > 1 ? [ns[0], ns[ns.length - 1]] : [ns[0] / 2, ns[0] * 2]}
                ticks={xTicks}
                tickFormatter={fmtN}
                tick={tick}
                tickLine={false}
                axisLine={false}
                label={{ value: "points in the tree (log scale)", position: "insideBottom", offset: -8, ...tick }}
              />
              <YAxis
                domain={[0, max]}
                ticks={[0, 0.25, 0.5, 0.75, 1].map((f) => f * max)}
                tickFormatter={fmt}
                tick={tick}
                tickLine={false}
                axisLine={false}
                width={46}
              />
              <ChartTooltip
                isAnimationActive={false}
                cursor={{ stroke: INK_2, strokeDasharray: "3 3" }}
                itemSorter={(item) => -Number(item.value)}
                content={
                  <ChartTooltipContent
                    className="max-w-96"
                    labelFormatter={(_, payload) => `n = ${Number(payload?.[0]?.payload?.n).toLocaleString()}`}
                    formatter={(value, name, item) => {
                      const i = Number(String(name).slice(1));
                      const sd = item.payload?.[errKey(i)] as number | undefined;
                      return (
                        <>
                          <span style={{ color: item.color }}>●</span>
                          <span className="text-muted-foreground">{config[String(name)]?.label ?? name}:</span>
                          <b className="ml-auto tabular-nums">{withSd(Number(value), sd)}</b>
                        </>
                      );
                    }}
                  />
                }
              />
              {series.map((_, i) => (
                <Line
                  key={key(i)}
                  dataKey={key(i)}
                  stroke={SERIES[i]}
                  strokeWidth={2}
                  strokeLinejoin="round"
                  dot={{ r: 4, fill: SERIES[i], stroke: SURFACE, strokeWidth: 2, fillOpacity: 1 }}
                  activeDot={false}
                  connectNulls
                  isAnimationActive={false}
                >
                  <ErrorBar dataKey={errKey(i)} width={4} strokeWidth={1.5} stroke={SERIES[i]} direction="y" />
                </Line>
              ))}
            </LineChart>
          </ChartContainer>
          {(series.length > 1 || all.length > MAX_SERIES) && (
            <Legend line className="pt-1" items={series.map((s, i) => ({ color: SERIES[i], label: s.label }))} />
          )}
          {seeds > 0 && (
            <Note>
              Each point is the mean of up to {seeds} runs with different seeds; the bars show ± one standard deviation.
            </Note>
          )}
          {all.length > MAX_SERIES && (
            <Note>
              Showing the first {MAX_SERIES} of {all.length} series. Narrow the result sets or settings above to see the
              rest.
            </Note>
          )}
          <Collapsible className="mt-1.5 text-xs">
            <CollapsibleTrigger className="cursor-pointer text-muted-foreground hover:text-foreground">
              Table
            </CollapsibleTrigger>
            <CollapsibleContent>
              <Table className="w-auto text-xs tabular-nums">
                <TableHeader>
                  <TableRow>
                    <TableHead className="h-auto py-0.5 pl-0">n</TableHead>
                    {series.map((s) => (
                      <TableHead key={s.label} className="h-auto py-0.5 text-right">
                        {s.label}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((row) => (
                    <TableRow key={row.n}>
                      <TableCell className="py-0.5 pl-0">{row.n.toLocaleString()}</TableCell>
                      {series.map((s, i) => (
                        <TableCell key={s.label} className="py-0.5 text-right">
                          {row[key(i)] === undefined ? fmt(NaN) : withSd(row[key(i)], row[errKey(i)])}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CollapsibleContent>
          </Collapsible>
        </>
      )}
    </div>
  );
}
