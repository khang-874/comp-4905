// Tower32 against the baseline, per group of runs: percent fewer simulated L1 misses, percent fewer measured L1 misses
// and percent less time (the paper's fig:hardware). A value that is unknown is n/a, not a bar.

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, ReferenceLine, XAxis, YAxis } from "recharts";
import { Legend } from "@/components/Legend";
import { Note } from "@/components/StatTable";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { Source } from "@/features/curves/metrics";
import { GRID, INK_2, SERIES } from "@/lib/colors";
import { orNA } from "./figureChoices";
import { DEFAULT_GROUPS, vsBaseline } from "./figures";

const BARS = [
  { key: "simL1", label: "L1 misses, simulated", color: SERIES[0] },
  { key: "hwL1", label: "L1 misses, measured", color: SERIES[1] },
  { key: "time", label: "time", color: SERIES[2] },
] as const;

const pct = (v: number) => `${v.toFixed(1)}%`;

export function VsBaselinePanel({
  sources,
  variant = "tower32",
  baseline = "baseline",
  groups = DEFAULT_GROUPS,
}: {
  sources: Source[];
  variant?: string;
  baseline?: string;
  groups?: string[];
}) {
  const rows = useMemo(() => vsBaseline(sources, variant, baseline, groups), [sources, variant, baseline, groups]);
  const config: ChartConfig = Object.fromEntries(BARS.map((b) => [b.key, { label: b.label, color: b.color }]));
  const tick = { fontSize: 11, fill: INK_2 };
  const known = rows.filter((r) => r.simL1 !== undefined || r.hwL1 !== undefined || r.time !== undefined);
  const na = rows.flatMap((r) => BARS.filter((b) => r[b.key] === undefined).map((b) => `${r.group}: ${b.label}`));

  return (
    <div>
      <h2 className="sr-only">
        {variant} against {baseline}
      </h2>
      {!known.length ? (
        <Note>
          No runs of {variant} and {baseline} in these groups ({groups.join(", ")}) in the shown result sets. The
          measured bars need hardware counters, which a run with the hardware option records.
        </Note>
      ) : (
        <>
          <div className="mt-0.5 mb-1 text-xs text-muted-foreground">
            Percent less than {baseline} for {variant}, from the means over seeds (positive: {variant} is better).
          </div>
          <ChartContainer
            config={config}
            className="aspect-auto h-[280px] w-full"
            aria-label="Percent less than the baseline"
          >
            <BarChart data={rows} margin={{ left: 0, right: 16, top: 18, bottom: 4 }} barCategoryGap="15%">
              <CartesianGrid vertical={false} stroke={GRID} />
              <ReferenceLine y={0} stroke={INK_2} />
              <XAxis dataKey="group" tick={tick} tickLine={false} axisLine={false} />
              <YAxis
                tick={tick}
                tickLine={false}
                axisLine={false}
                width={46}
                tickFormatter={(v: number) => `${v}%`}
                label={{ value: "percent less than baseline", angle: -90, position: "insideLeft", offset: 12, ...tick }}
              />
              <ChartTooltip
                isAnimationActive={false}
                cursor={{ fill: GRID, opacity: 0.4 }}
                content={
                  <ChartTooltipContent
                    formatter={(v, name) => `${String(name)}: ${orNA(v == null ? undefined : Number(v), pct)}`}
                  />
                }
              />
              {BARS.map((b) => (
                <Bar key={b.key} dataKey={b.key} fill={b.color} isAnimationActive={false}>
                  <LabelList
                    dataKey={b.key}
                    position="top"
                    fontSize={10}
                    fill={INK_2}
                    formatter={(x) => (x == null ? "" : pct(Number(x)))}
                  />
                </Bar>
              ))}
            </BarChart>
          </ChartContainer>
          <Legend className="pt-1" items={BARS.map((b) => ({ color: b.color, label: b.label }))} />
          {na.length > 0 && (
            <Note>
              n/a (not drawn): {na.join("; ")}. A measured value is n/a when the counters could not be read (they need{" "}
              <code>kernel.perf_event_paranoid</code> ≤ 2) or there is no run.
            </Note>
          )}
        </>
      )}
    </div>
  );
}
