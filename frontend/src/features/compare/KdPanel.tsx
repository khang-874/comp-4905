// The skip quadtree against nanoflann's kd-tree and PCL's octree: time per operation of each structure, one group of
// bars per query, on a log axis (the queries' times span from hundreds of ns to milliseconds).

import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { Choice } from "@/components/Field";
import { ControlsCard } from "@/components/ControlsCard";
import { Panel } from "@/components/Panel";
import { Legend } from "@/components/Legend";
import { Note } from "@/components/StatTable";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { Source } from "@/features/curves/metrics";
import { GRID, INK_2, SERIES } from "@/lib/colors";
import { fmt, fmtN } from "@/lib/format";
import { useResults } from "@/state/results";
import {
  countLabel,
  decadeTicks,
  fmtMetric,
  labelLines,
  kdBars,
  kdDepthSeries,
  kdEntries,
  kdFitView,
  kdSetOptions,
  kdSets,
  type KdBar,
  type KdView,
} from "./kd";
import { KdDepthChart } from "./KdDepthChart";
import { KdRunner } from "./KdRunner";
import { KdViewControls } from "./KdViewControls";

// The structures, in the order of the bars within a query. The others are drawn only where the file has them.
const STRUCTURES = [
  { key: "sqt", label: "skip quadtree (tower32)", color: SERIES[0] },
  { key: "sqtOff", label: "skip quadtree, shortcut off", color: SERIES[4] },
  { key: "tomb", label: "skip quadtree, tombstone32", color: SERIES[2] },
  { key: "kd", label: "kd-tree (nanoflann)", color: SERIES[1] },
  { key: "pcl", label: "PCL octree", color: SERIES[3] },
] as const;

const TITLE = { time: "Time per operation", l1: "L1 misses per operation", llc: "Last-level misses per operation" };

const when = (iso: string) => iso.slice(0, 16).replace("T", " ");

export function KdPanel({ sources }: { sources: Source[] }) {
  const add = useResults((st) => st.add);
  const sets = useMemo(() => kdSets(kdEntries(sources)), [sources]);
  const [wantSet, setWantSet] = useState<string | undefined>();
  const [want, setWant] = useState<Partial<KdView>>({});
  const current = sets.find((x) => x.set === wantSet) ?? sets[0]; // the newest unless one was picked
  const set = current?.set ?? "";
  const options = useMemo(() => kdSetOptions(sources, set), [sources, set]);
  const view = useMemo(() => kdFitView(options, want), [options, want]);
  const layout = options.depths.length > 0 ? view.layout : "bars";
  const drawnView = useMemo(() => ({ ...view, layout }), [view, layout]);
  const data = useMemo(() => (set ? kdBars(sources, set, drawnView) : []), [sources, set, drawnView]);
  const lines = useMemo(
    () => (set && layout === "depth" ? kdDepthSeries(sources, set, drawnView) : []),
    [sources, set, layout, drawnView],
  );
  const showRatios = view.ratios === true;
  const metric = view.metric;
  const drawn = STRUCTURES.filter((s) => data.some((c) => c[s.key] !== undefined));
  const ticks = decadeTicks(data.flatMap((c) => drawn.map((s) => c[s.key] ?? 0)));
  const config: ChartConfig = Object.fromEntries(drawn.map((s) => [s.key, { label: s.label, color: s.color }]));
  const tick = { fontSize: 11, fill: INK_2 };
  const several = view.ns.length > 1 || view.dists.length > 1;
  const withRatio = data.filter((b) => b.ratio !== undefined);
  // the most lines a name under a column takes, for the height of the label area
  const labelRows = Math.max(1, ...data.map((b) => labelLines(b.label).length));
  const labelH = 22 + 13 * labelRows;
  const chartH = 300 + 13 * labelRows;
  const margin = { left: 0, right: 8, top: 8, bottom: 4 };
  const yAxis = {
    type: "number" as const,
    scale: "log" as const,
    domain: [ticks[0], ticks[ticks.length - 1]],
    ticks,
    allowDataOverflow: true,
    tickFormatter: (v: number) => fmtMetric(metric, v),
    tick,
    tickLine: false,
    axisLine: false,
    width: 62,
  };
  const subLabel = (b: KdBar) =>
    several ? `${fmtN(b.n)} · ${b.dist}` : countLabel({ group: b.group, queries: b.queries });

  return (
    <div className="flex h-full min-h-0 gap-2">
      <ControlsCard>
        <KdRunner
          onResult={add}
          onShow={(set, v) => {
            setWantSet(set);
            setWant(v);
          }}
          sets={sets.map((x) => x.set)}
        />
      </ControlsCard>
      <Panel className="min-h-0 min-w-0 flex-1" title="Against nanoflann's kd-tree and PCL's octree">
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-2.5">
          {!current ? (
            <Note>
              No kd-tree comparison in the result files yet. Press “Run comparison” on the left, or run{" "}
              <code>sqt_bench --mode kd --variant tower32 --alloc arena</code>.
            </Note>
          ) : (
            <>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  result set
                  <Choice
                    value={current.set}
                    onChange={(v) => {
                      setWantSet(v);
                      setWant({});
                    }}
                    options={sets.map(
                      (x, i) =>
                        [x.set, `${x.set} · ${when(x.created)}${i === 0 ? " (newest)" : ""}`] as [string, string],
                    )}
                    className="w-auto max-w-full"
                  />
                </span>
              </div>
              <KdViewControls options={options} view={{ ...view, layout }} onView={(p) => setWant({ ...view, ...p })} />
              <div className="mt-1.5 mb-1 text-xs text-muted-foreground">
                {TITLE[metric]} of each structure, from the same queries on the same points; lower is better. The axis
                is logarithmic: one gridline is ten times
                {metric === "time" ? "" : " (a counter that is n/a for a structure leaves its bar out)"}. The skip
                quadtree is tower32, built in one pass, exact answers; the kd-tree is nanoflann as shipped, only its
                leaf size is tuned; PCL’s octree (2D points at z = 0, 3D points as they are) is drawn where the file has
                it, and tombstone32 where the run measured it. Box and ball sizes are fractions of the width of the
                whole space (width × height, or across), and the area is a fraction of its area. In 3D the quadtree has
                no whole-cell shortcut, so its large-box times are not those of the 2D runs.
              </div>
              {layout === "depth" ? (
                <>
                  {lines.length ? (
                    <KdDepthChart lines={lines} metric={metric} />
                  ) : (
                    <Note>
                      {metric === "time"
                        ? "No PCL rows for these queries at this size and distribution."
                        : "No PCL rows with a readable counter for these queries at this size and distribution (n/a: the counters need kernel.perf_event_paranoid ≤ 2)."}
                    </Note>
                  )}
                  <Legend
                    line
                    className="pt-1"
                    items={[
                      { color: SERIES[3], label: "PCL octree" },
                      { color: SERIES[0], label: "skip quadtree (dashed)" },
                      { color: SERIES[1], label: "kd-tree (dotted)" },
                    ]}
                  />
                </>
              ) : (
                <>
                  {data.length === 0 && (
                    <Note>
                      {metric === "time" ? (
                        "Nothing to draw for these ticks."
                      ) : (
                        <>
                          The hardware counters were not readable on the machine that ran this set (n/a). They need{" "}
                          <code>kernel.perf_event_paranoid</code> ≤ 2.
                        </>
                      )}
                    </Note>
                  )}
                  {/* Columns, one group per query (and size, distribution); wider than the panel scrolls sideways. */}
                  {/* The value axis is a chart of its own, pinned on the left; the columns scroll sideways beside it.
                      Both have the same height, margins and label area, so their gridlines line up. */}
                  <div className="flex">
                    <ChartContainer
                      config={config}
                      className="aspect-auto shrink-0"
                      style={{ height: chartH, width: 62 }}
                    >
                      <BarChart data={data} margin={margin}>
                        <YAxis {...yAxis} />
                        <XAxis dataKey="id" height={labelH} tick={false} tickLine={false} axisLine={false} />
                      </BarChart>
                    </ChartContainer>
                    <div className="min-w-0 flex-1 overflow-x-auto">
                      <ChartContainer
                        config={config}
                        className="aspect-auto min-w-full"
                        style={{
                          height: chartH,
                          width: 8 + data.length * Math.max(110, 16 + drawn.length * 14),
                        }}
                        aria-label="Time per operation of each structure, per query"
                      >
                        <BarChart data={data} margin={margin} barCategoryGap={8} barGap={1}>
                          <CartesianGrid vertical={false} stroke={GRID} />
                          <YAxis {...yAxis} hide />
                          <XAxis
                            type="category"
                            dataKey="id"
                            height={labelH}
                            tick={({
                              x: tx,
                              y,
                              payload,
                            }: {
                              x?: number | string;
                              y?: number | string;
                              payload?: { value: string };
                            }) => {
                              const x = Number(tx);
                              const c = data.find((d) => d.id === payload?.value);
                              // the name wrapped to the column's width, then the size and distribution (or the count)
                              return (
                                <text x={x} y={Number(y) + 4} textAnchor="middle" {...tick}>
                                  {labelLines(c?.label ?? "").map((line, i) => (
                                    <tspan key={i} x={x} dy={i ? "1.2em" : "0.71em"}>
                                      {line}
                                    </tspan>
                                  ))}
                                  <tspan x={x} dy="1.25em" fontSize={10} opacity={0.75}>
                                    {c ? subLabel(c) : ""}
                                  </tspan>
                                </text>
                              );
                            }}
                            tickLine={false}
                            axisLine={false}
                            interval={0}
                          />
                          <ChartTooltip
                            isAnimationActive={false}
                            cursor={{ fill: GRID, opacity: 0.4 }}
                            content={
                              <ChartTooltipContent
                                hideIndicator
                                labelFormatter={(_, p) => {
                                  const c = p?.[0]?.payload as KdBar | undefined;
                                  return c && `${c.label} · ${fmtN(c.n)} · ${c.dist}`;
                                }}
                                // Called once per bar under the pointer: each call writes its own structure's line, and
                                // the last one adds the counts.
                                formatter={(_, __, item) => {
                                  const c = item.payload as KdBar;
                                  const st = drawn.find((x) => x.key === item.dataKey);
                                  const v = st && c[st.key];
                                  if (!st || v === undefined) return null;
                                  const present = drawn.filter((x) => c[x.key] !== undefined);
                                  const absent = drawn.filter((x) => c[x.key] === undefined);
                                  const last = present[present.length - 1]?.key === st.key;
                                  return (
                                    <div className="grid w-full gap-0.5 tabular-nums">
                                      <div className="flex items-center gap-1.5">
                                        <span
                                          className="size-2.5 shrink-0 rounded-[2px]"
                                          style={{ background: st.color }}
                                        />
                                        <span>
                                          {st.label} <b>{fmtMetric(metric, v)}</b>
                                          {st.key !== "kd" && c.kd !== undefined && c.kd > 0 && (
                                            <> ({(v / c.kd).toFixed(2)}× the kd-tree)</>
                                          )}
                                        </span>
                                      </div>
                                      {last && (
                                        <div className="text-muted-foreground">
                                          {absent.length > 0 && <>n/a: {absent.map((x) => x.label).join(", ")} · </>}
                                          {c.queries !== undefined &&
                                            countLabel({ group: c.group, queries: c.queries })}
                                          {c.results !== undefined && <> · {fmt(c.results)} results</>}
                                          {c.runs > 1 && (
                                            <>
                                              {" "}
                                              · {view.aggregate} of {c.runs} runs
                                            </>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                  );
                                }}
                              />
                            }
                          />
                          {drawn.map((st) => (
                            <Bar key={st.key} dataKey={st.key} isAnimationActive={false} barSize={11} fill={st.color} />
                          ))}
                        </BarChart>
                      </ChartContainer>
                    </div>
                  </div>
                  <Legend className="pt-1" items={drawn.map((st) => ({ color: st.color, label: st.label }))} />
                </>
              )}
              {showRatios && layout === "bars" && (
                <table className="mt-2 text-xs tabular-nums" aria-label="Ratios of the skip quadtree to the kd-tree">
                  <caption className="pb-1 text-left text-muted-foreground">
                    quadtree / kd-tree of the shown measure; above 1:{" "}
                    {metric === "time" ? "the kd-tree is faster" : "the quadtree misses more"}
                  </caption>
                  <thead>
                    <tr className="border-b text-left text-muted-foreground">
                      <th className="pr-4 font-normal">query</th>
                      <th className="pr-4 font-normal">points</th>
                      <th className="pr-4 font-normal">distribution</th>
                      <th className="text-right font-normal">quadtree / kd-tree</th>
                    </tr>
                  </thead>
                  <tbody>
                    {withRatio.map((b) => (
                      <tr key={b.id} className="border-b border-border/50">
                        <td className="pr-4">{b.label}</td>
                        <td className="pr-4">{fmtN(b.n)}</td>
                        <td className="pr-4">{b.dist}</td>
                        <td className="text-right">{(b.ratio as number).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}
        </div>
      </Panel>
    </div>
  );
}
