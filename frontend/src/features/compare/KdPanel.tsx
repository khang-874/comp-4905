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
  KD_DIMS,
  countLabel,
  decadeTicks,
  fmtNs,
  kdCompare,
  kdEntries,
  kdResolve,
  kdSets,
  type KdDim,
  type KdPick,
} from "./kd";
import { KdRunner } from "./KdRunner";

// The structures, in the order of the bars within a query. tombstone32 and PCL are drawn only where the file has them.
const STRUCTURES = [
  { key: "sqt", label: "skip quadtree (tower32)", color: SERIES[0] },
  { key: "tomb", label: "skip quadtree, tombstone32", color: SERIES[2] },
  { key: "kd", label: "kd-tree (nanoflann)", color: SERIES[1] },
  { key: "pcl", label: "PCL octree", color: SERIES[3] },
] as const;

const when = (iso: string) => iso.slice(0, 16).replace("T", " ");
const LABEL: Record<KdDim, string> = { n: "points", dist: "distribution", queryMode: "queries", leaf: "kd leaf size" };
const show = (d: KdDim, v: string) =>
  d === "n" ? fmtN(Number(v)) : d === "queryMode" ? (v === "data" ? "at stored points" : "at random points") : v;

export function KdPanel({ sources }: { sources: Source[] }) {
  const add = useResults((st) => st.add);
  const sets = useMemo(() => kdSets(kdEntries(sources)), [sources]);
  const [wantSet, setWantSet] = useState<string | undefined>();
  const [pick, setPick] = useState<KdPick>({});
  const current = sets.find((x) => x.set === wantSet) ?? sets[0]; // the newest unless one was picked
  const resolved = current && kdResolve(current, pick);
  const key = resolved?.entry?.key;
  const cells = useMemo(() => kdCompare(sources, key), [sources, key]);
  const data = cells;
  const drawn = STRUCTURES.filter((s) => data.some((c) => c[s.key] !== undefined));
  const ticks = decadeTicks(data.flatMap((c) => drawn.map((s) => c[s.key] ?? 0)));
  const config: ChartConfig = Object.fromEntries(drawn.map((s) => [s.key, { label: s.label, color: s.color }]));
  const tick = { fontSize: 11, fill: INK_2 };

  return (
    <div className="flex h-full min-h-0 gap-2">
      <ControlsCard>
        <KdRunner
          onResult={add}
          onRan={(k) => {
            // show the entry that was just run: its set first, then its settings
            const e = sets.flatMap((x) => x.entries).find((x) => x.key === k);
            if (!e) return;
            setWantSet(e.set);
            setPick({ n: String(e.n), dist: e.dist, queryMode: e.queryMode, leaf: String(e.leaf) });
          }}
        />
      </ControlsCard>
      <Panel className="min-h-0 min-w-0 flex-1" title="Against nanoflann's kd-tree and PCL's octree">
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-2.5">
          {!cells.length ? (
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
                      setPick({});
                    }}
                    options={sets.map(
                      (x, i) =>
                        [x.set, `${x.set} · ${when(x.created)}${i === 0 ? " (newest)" : ""}`] as [string, string],
                    )}
                    className="w-auto max-w-full"
                  />
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                {KD_DIMS.map((d) => (
                  <span key={d} className="inline-flex items-center gap-1.5">
                    {LABEL[d]}
                    <Choice
                      value={resolved.chosen[d]}
                      onChange={(v) => setPick({ ...resolved.chosen, [d]: v })}
                      options={resolved.options[d].map((v) => [v, show(d, v)] as [string, string])}
                      className="w-auto"
                    />
                  </span>
                ))}
                {resolved.entry && (
                  <span>
                    {resolved.entry.seeds.length === 1
                      ? `seed ${resolved.entry.seeds[0]}`
                      : `seeds ${resolved.entry.seeds.join(", ")} averaged`}
                  </span>
                )}
              </div>
              <div className="mt-0.5 mb-1 text-xs text-muted-foreground">
                Time per operation of each structure, from the same queries on the same points; shorter is faster. The
                axis is logarithmic: one gridline is ten times. The skip quadtree is tower32, built in one pass, exact
                answers; the kd-tree is nanoflann as shipped, only its leaf size is tuned; PCL’s octree (2D points at z
                = 0, 3D points as they are) is drawn where the file has it, and tombstone32 where the run measured it.
                Box and ball sizes are fractions of the width of the whole space (width × height, or across), and the
                area is a fraction of its area. In 3D the quadtree has no whole-cell shortcut, so its large-box times
                are not those of the 2D runs.
              </div>
              <ChartContainer
                config={config}
                className="aspect-auto w-full"
                style={{ height: 34 + data.length * (8 + drawn.length * 11) }}
                aria-label="Time per operation of each structure, per query"
              >
                <BarChart
                  data={data}
                  layout="vertical"
                  margin={{ left: 0, right: 16, top: 4, bottom: 4 }}
                  barCategoryGap={4}
                  barGap={1}
                >
                  <CartesianGrid horizontal={false} stroke={GRID} />
                  <XAxis
                    type="number"
                    scale="log"
                    domain={[ticks[0], ticks[ticks.length - 1]]}
                    ticks={ticks}
                    allowDataOverflow
                    tickFormatter={fmtNs}
                    tick={tick}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="what"
                    width={200}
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
                      const c = data.find((d) => d.what === payload?.value);
                      return (
                        <text x={x - 4} y={Number(y)} textAnchor="end" {...tick}>
                          <tspan x={x - 4} dy="-0.15em">
                            {payload?.value}
                          </tspan>
                          <tspan x={x - 4} dy="1.25em" fontSize={10} opacity={0.75}>
                            {c ? countLabel(c) : ""}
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
                        labelFormatter={(_, p) => p?.[0]?.payload?.what}
                        // Called once per bar under the pointer: each call writes its own structure's line, and the
                        // last one adds the counts.
                        formatter={(_, __, item) => {
                          const c = item.payload as (typeof data)[number];
                          const st = drawn.find((x) => x.key === item.dataKey);
                          const v = st && c[st.key];
                          if (!st || v === undefined) return null;
                          const present = drawn.filter((x) => c[x.key] !== undefined);
                          const last = present[present.length - 1]?.key === st.key;
                          return (
                            <div className="grid w-full gap-0.5 tabular-nums">
                              <div className="flex items-center gap-1.5">
                                <span className="size-2.5 shrink-0 rounded-[2px]" style={{ background: st.color }} />
                                <span>
                                  {st.label} <b>{fmtNs(v)}</b>
                                  {st.key !== "kd" && <> ({(v / c.kd).toFixed(2)}× the kd-tree)</>}
                                </span>
                              </div>
                              {last && (
                                <div className="text-muted-foreground">
                                  {c.queries !== undefined && countLabel(c)}
                                  {c.results !== undefined && <> · {fmt(c.results)} results</>}
                                  {c.runs > 1 && <> · mean of {c.runs} runs</>}
                                </div>
                              )}
                            </div>
                          );
                        }}
                      />
                    }
                  />
                  {drawn.map((st) => (
                    <Bar key={st.key} dataKey={st.key} isAnimationActive={false} barSize={9} fill={st.color} />
                  ))}
                </BarChart>
              </ChartContainer>
              <Legend className="pt-1" items={drawn.map((st) => ({ color: st.color, label: st.label }))} />
            </>
          )}
        </div>
      </Panel>
    </div>
  );
}
