// Simulated misses per operation of one locate, one group of bars per size and one bar per variant, the value written
// on each bar (the paper's fig:simulated).

import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";
import { Choice } from "@/components/Field";
import { Legend } from "@/components/Legend";
import { Note } from "@/components/StatTable";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { Source } from "@/features/curves/metrics";
import { GRID, INK_2 } from "@/lib/colors";
import { fmt, fmtN } from "@/lib/format";
import { variantColor } from "./compare";
import { locateSizes, locateVariants } from "./figureChoices";
import { sizeBars } from "./figures";

const METRICS: [string, string][] = [
  ["L1", "L1 misses"],
  ["last", "last-level misses"],
];

// `metric`, `variants` and `ns` come from a paper preset; by hand they are the variants and sizes in the visible data.
export function SizeBarsPanel({
  sources,
  metric: metricProp,
  variants: variantsProp,
  ns: nsProp,
}: {
  sources: Source[];
  metric?: "L1" | "last";
  variants?: string[];
  ns?: number[];
}) {
  const [metric, setMetric] = useState<"L1" | "last">(metricProp ?? "L1");
  const variants = useMemo(() => variantsProp ?? locateVariants(sources), [variantsProp, sources]);
  const ns = useMemo(() => nsProp ?? locateSizes(sources), [nsProp, sources]);
  const rows = useMemo(() => sizeBars(sources, metric, variants, ns), [sources, metric, variants, ns]);
  const drawn = variants.filter((v) => rows.some((r) => r.values[v] !== undefined));
  const missing = variants.filter((v) => !drawn.includes(v));
  const data = rows.map((r) => ({ label: fmtN(r.n), ...r.values }));
  const config: ChartConfig = Object.fromEntries(drawn.map((v) => [v, { label: v, color: variantColor(v) }]));
  const tick = { fontSize: 11, fill: INK_2 };

  return (
    <div>
      <h2 className="sr-only">Simulated misses at each size</h2>
      {!drawn.length ? (
        <Note>No simulated locate run in the shown result sets for these variants and sizes.</Note>
      ) : (
        <>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            misses of
            <Choice value={metric} onChange={(v) => setMetric(v as "L1" | "last")} options={METRICS} className="w-44" />
          </div>
          <div className="mt-0.5 mb-1 text-xs text-muted-foreground">
            Simulated {metric === "L1" ? "L1" : "last-level"} misses per locate, machine model; mean over seeds. Lower
            is better.
          </div>
          <ChartContainer config={config} className="aspect-auto h-[280px] w-full" aria-label="Misses at each size">
            <BarChart data={data} margin={{ left: 0, right: 16, top: 18, bottom: 4 }} barCategoryGap="15%">
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis dataKey="label" tick={tick} tickLine={false} axisLine={false} />
              <YAxis tick={tick} tickLine={false} axisLine={false} width={46} tickFormatter={fmt} />
              <ChartTooltip
                isAnimationActive={false}
                cursor={{ fill: GRID, opacity: 0.4 }}
                content={<ChartTooltipContent />}
              />
              {drawn.map((v) => (
                <Bar key={v} dataKey={v} fill={variantColor(v)} isAnimationActive={false}>
                  <LabelList
                    dataKey={v}
                    position="top"
                    fontSize={10}
                    fill={INK_2}
                    formatter={(x) => (x == null ? "" : fmt(Number(x)))}
                  />
                </Bar>
              ))}
            </BarChart>
          </ChartContainer>
          <Legend className="pt-1" items={drawn.map((v) => ({ color: variantColor(v), label: v }))} />
          {missing.length > 0 && <Note>No simulated run for {missing.join(", ")} (n/a).</Note>}
        </>
      )}
    </div>
  );
}
