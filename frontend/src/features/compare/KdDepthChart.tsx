// PCL's octree against its depth: one small chart per query, PCL as a line, the quadtree and the kd-tree as flat
// dashed reference lines (the same runs' values, shortcut on). Log y axis.

import { CartesianGrid, Line, LineChart, ReferenceLine, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { GRID, INK_2, SERIES } from "@/lib/colors";
import { decadeTicks, fmtMetric, type KdDepthLine, type KdMetric } from "./kd";

const config: ChartConfig = {
  pcl: { label: "PCL octree", color: SERIES[3] },
};

export function KdDepthChart({ lines, metric }: { lines: KdDepthLine[]; metric: KdMetric }) {
  const tick = { fontSize: 11, fill: INK_2 };
  return (
    <div className="flex flex-wrap gap-3" aria-label="PCL octree against its depth, per query">
      {lines.map((l) => {
        const ticks = decadeTicks([...l.points.map((p) => p.pcl), l.sqt ?? 0, l.kd ?? 0]);
        return (
          <div key={l.query} className="min-w-[260px] flex-1">
            <div className="text-xs font-medium">{l.label}</div>
            <ChartContainer config={config} className="aspect-auto h-[190px] w-full">
              <LineChart data={l.points} margin={{ left: 0, right: 12, top: 8, bottom: 14 }}>
                <CartesianGrid vertical={false} stroke={GRID} />
                <XAxis
                  dataKey="depth"
                  type="number"
                  domain={["dataMin", "dataMax"]}
                  allowDecimals={false}
                  tick={tick}
                  tickLine={false}
                  axisLine={false}
                  label={{ value: "PCL octree depth", position: "insideBottom", offset: -8, ...tick }}
                />
                <YAxis
                  scale="log"
                  domain={[ticks[0], ticks[ticks.length - 1]]}
                  ticks={ticks}
                  allowDataOverflow
                  width={56}
                  tick={tick}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => fmtMetric(metric, v)}
                />
                <ChartTooltip
                  isAnimationActive={false}
                  cursor={{ stroke: INK_2, strokeDasharray: "3 3" }}
                  content={
                    <ChartTooltipContent
                      hideIndicator
                      labelFormatter={(_, p) => `depth ${p?.[0]?.payload?.depth}`}
                      formatter={(value) => (
                        <span className="tabular-nums">
                          PCL octree <b>{fmtMetric(metric, Number(value))}</b>
                          {l.sqt !== undefined && <> · skip quadtree {fmtMetric(metric, l.sqt)}</>}
                          {l.kd !== undefined && <> · kd-tree {fmtMetric(metric, l.kd)}</>}
                        </span>
                      )}
                    />
                  }
                />
                {l.sqt !== undefined && l.sqt > 0 && (
                  <ReferenceLine y={l.sqt} stroke={SERIES[0]} strokeDasharray="5 4" strokeWidth={2} />
                )}
                {l.kd !== undefined && l.kd > 0 && (
                  <ReferenceLine y={l.kd} stroke={SERIES[1]} strokeDasharray="2 3" strokeWidth={2} />
                )}
                <Line
                  dataKey="pcl"
                  stroke={SERIES[3]}
                  strokeWidth={2}
                  dot={{ r: 3.5, fill: SERIES[3], stroke: SERIES[3], fillOpacity: 1 }}
                  activeDot={false}
                  isAnimationActive={false}
                />
              </LineChart>
            </ChartContainer>
          </div>
        );
      })}
    </div>
  );
}
