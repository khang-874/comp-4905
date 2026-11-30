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
import { KD_DIMS, countLabel, kdCompare, kdEntries, kdResolve, kdSets, type KdDim, type KdPick } from "./kd";
import { KdRunner } from "./KdRunner";

const FASTER = SERIES[0];
const SLOWER = SERIES[1];
const PCL_COLOR = SERIES[3];
const clampLog = (r: number) => Math.log2(Math.min(16, Math.max(1 / 16, r)));
const TICKS = [-4, -3, -2, -1, 0, 1, 2, 3, 4]; // log2 of the ratio
const tickLabel = (v: number) => (v === 0 ? "1" : v > 0 ? `${2 ** v}×` : `1/${2 ** -v}`);

const when = (iso: string) => iso.slice(0, 16).replace("T", " ");
const LABEL: Record<KdDim, string> = { n: "points", dist: "distribution", queryMode: "queries", leaf: "kd leaf size" };
const show = (d: KdDim, v: string) =>
  d === "n" ? fmtN(Number(v)) : d === "queryMode" ? (v === "data" ? "at stored points" : "at random points") : v;

export function KdPanel({ sources }: { sources: Source[] }) {
  const add = useResults((st) => st.add);
  const sets = useMemo(() => kdSets(kdEntries(sources)), [sources]);
  const [wantSet, setWantSet] = useState<string | undefined>();
  const [pick, setPick] = useState<KdPick>({});
  const [drawn, setDrawn] = useState<"both" | "sqt" | "pcl">("both"); // which structures are drawn against the kd-tree
  const current = sets.find((x) => x.set === wantSet) ?? sets[0]; // the newest unless one was picked
  const resolved = current && kdResolve(current, pick);
  const key = resolved?.entry?.key;
  const cells = useMemo(() => kdCompare(sources, key), [sources, key]);
  const data = cells.map((c) => ({
    ...c,
    x: clampLog(c.ratio),
    xp: c.pcl === undefined ? undefined : clampLog(c.pcl / c.kd),
  }));
  const hasPcl = data.some((c) => c.pcl !== undefined);
  const showSqt = drawn !== "pcl" || !hasPcl;
  const showPcl = hasPcl && drawn !== "sqt";
  const config: ChartConfig = { x: { label: "time ratio" } };
  const tick = { fontSize: 11, fill: INK_2 };

  return (
    <div className="rounded-md border bg-card px-3 py-2.5">
      <h2 className="text-sm font-bold">Against nanoflann's kd-tree and PCL's octree</h2>
      <div className="mt-1" />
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
      {!cells.length ? (
        <Note>
          No kd-tree comparison in the result files yet. Press “Run comparison” above, or run{" "}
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
                  (x, i) => [x.set, `${x.set} · ${when(x.created)}${i === 0 ? " (newest)" : ""}`] as [string, string],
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
            {hasPcl && (
              <span className="inline-flex items-center gap-1.5">
                drawn against the kd-tree
                <Choice
                  value={drawn}
                  onChange={(v) => setDrawn(v as "both" | "sqt" | "pcl")}
                  options={[
                    ["both", "skip quadtree and PCL octree"],
                    ["sqt", "skip quadtree"],
                    ["pcl", "PCL octree"],
                  ]}
                  className="w-auto"
                />
              </span>
            )}
            {resolved.entry && (
              <span>
                {resolved.entry.seeds.length === 1
                  ? `seed ${resolved.entry.seeds[0]}`
                  : `seeds ${resolved.entry.seeds.join(", ")} averaged`}
              </span>
            )}
          </div>
          <div className="mt-0.5 mb-1 text-xs text-muted-foreground">
            Time of the skip quadtree (tower32, built in one pass, exact answers) divided by the kd-tree’s, from the
            same queries on the same points. Box and ball sizes are fractions of the width of the whole space (width ×
            height, or across), and the area is a fraction of its area. Left of 1 the quadtree is faster. The kd-tree is
            nanoflann as shipped, only its leaf size is tuned. Bars are cut at 16×. Where the file has PCL’s octree (2D
            points at z = 0, 3D points as they are), a second bar gives its time over the kd-tree’s. In 3D the quadtree
            has no whole-cell shortcut, so its large-box times are not those of the 2D runs.
          </div>
          <ChartContainer
            config={config}
            className="aspect-auto w-full"
            style={{ height: 34 + data.length * (showSqt && showPcl ? 44 : 30) }}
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
                          {c.pcl !== undefined && (
                            <div>
                              PCL octree <b>{fmt(c.pcl)}</b> ns (ratio to the kd-tree <b>{(c.pcl / c.kd).toFixed(2)}</b>
                              )
                            </div>
                          )}
                          {c.tomb !== undefined && (
                            <div>
                              tombstone variant <b>{fmt(c.tomb)}</b> ns (ratio to the kd-tree{" "}
                              <b>{(c.tomb / c.kd).toFixed(2)}</b>)
                            </div>
                          )}
                          <div>
                            ratio <b>{c.ratio.toFixed(2)}</b>
                            {c.queries !== undefined && <> · {countLabel(c)}</>}
                            {c.results !== undefined && <> · {fmt(c.results)} results</>}
                            {c.runs > 1 && <> · mean of {c.runs} runs</>}
                          </div>
                        </div>
                      );
                    }}
                  />
                }
              />
              {showSqt && (
                <Bar dataKey="x" isAnimationActive={false} barSize={14}>
                  {data.map((c) => (
                    <Cell key={`${c.group}|${c.what}`} fill={c.ratio < 1 ? FASTER : SLOWER} />
                  ))}
                </Bar>
              )}
              {showPcl && <Bar dataKey="xp" isAnimationActive={false} barSize={14} fill={PCL_COLOR} />}
            </BarChart>
          </ChartContainer>
          <Legend
            className="pt-1"
            items={[
              { color: FASTER, label: "quadtree faster" },
              { color: SLOWER, label: "kd-tree faster" },
              ...(showPcl ? [{ color: PCL_COLOR, label: "PCL octree (second bar, its time over the kd-tree’s)" }] : []),
            ]}
          />
        </>
      )}
    </div>
  );
}
