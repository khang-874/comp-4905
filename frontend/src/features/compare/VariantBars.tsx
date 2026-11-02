// One metric for every operation, a bar per variant. Relative to the baseline by default, because the operations
// differ in scale (a range query costs several times a locate) and "how much better" is the question.

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, ReferenceLine, XAxis, YAxis } from "recharts";
import { Legend } from "@/components/Legend";
import { Note } from "@/components/StatTable";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { GRID, INK_2 } from "@/lib/colors";
import { fmt } from "@/lib/format";
import { reduction, variantColor, type CompareData } from "./compare";

export function VariantBars({ data, metric }: { data: CompareData; metric: string }) {
  const [relative, setRelative] = useState(true);
  const hasBase = data.variants.includes("baseline");
  const rel = relative && hasBase;
  const rows = data.rows.map((r) => {
    const base = r.values.get("baseline");
    const row: Record<string, number | string> = { op: r.op };
    for (const v of data.variants) {
      const x = r.values.get(v);
      if (x === undefined) continue;
      if (!rel) row[v] = x;
      else if (base) row[v] = (x / base) * 100;
    }
    return row;
  });
  const config: ChartConfig = Object.fromEntries(data.variants.map((v) => [v, { label: v, color: variantColor(v) }]));
  const tick = { fontSize: 11, fill: INK_2 };

  return (
    <div className="rounded-md border bg-card px-3 py-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-bold">{metric}</h2>
        <label className="inline-flex items-center gap-1.5 text-xs">
          <Checkbox checked={rel} disabled={!hasBase} onCheckedChange={(c) => setRelative(c === true)} />
          as a share of the baseline
        </label>
      </div>
      {!rows.length ? (
        <Note>
          No data at this size. Run a sweep with several variants and operations on the Miss curves tab, or tick a
          result set.
        </Note>
      ) : (
        <>
          <ChartContainer config={config} className="aspect-auto h-[280px] w-full" aria-label={metric}>
            <BarChart data={rows} margin={{ left: 0, right: 16, top: 10, bottom: 4 }} barCategoryGap="22%">
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis dataKey="op" tick={tick} tickLine={false} axisLine={false} />
              <YAxis
                tick={tick}
                tickLine={false}
                axisLine={false}
                width={46}
                tickFormatter={(v: number) => (rel ? `${v}%` : fmt(v))}
              />
              {rel && <ReferenceLine y={100} stroke={INK_2} strokeDasharray="3 3" />}
              <ChartTooltip
                isAnimationActive={false}
                cursor={{ fill: GRID, opacity: 0.4 }}
                content={
                  <ChartTooltipContent
                    formatter={(value, name, item) => (
                      <>
                        <span style={{ color: item.color }}>●</span>
                        <span className="text-muted-foreground">{String(name)}:</span>
                        <b className="ml-auto tabular-nums">{rel ? `${fmt(Number(value))}%` : fmt(Number(value))}</b>
                      </>
                    )}
                  />
                }
              />
              {data.variants.map((v) => (
                <Bar key={v} dataKey={v} fill={variantColor(v)} radius={[2, 2, 0, 0]} isAnimationActive={false} />
              ))}
            </BarChart>
          </ChartContainer>
          <Legend className="pt-1" items={data.variants.map((v) => ({ color: variantColor(v), label: v }))} />
          <Table className="mt-2 w-auto text-xs tabular-nums">
            <TableHeader>
              <TableRow>
                <TableHead className="h-auto py-0.5 pl-0">operation</TableHead>
                {data.variants.map((v) => (
                  <TableHead key={v} className="h-auto py-0.5 text-right">
                    {v}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rows.map((r) => {
                const base = r.values.get("baseline");
                return (
                  <TableRow key={r.op}>
                    <TableCell className="py-0.5 pl-0">{r.op}</TableCell>
                    {data.variants.map((v) => {
                      const x = r.values.get(v);
                      const red = v === "baseline" ? undefined : reduction(base, x);
                      return (
                        <TableCell key={v} className="py-0.5 text-right">
                          {x === undefined ? "–" : fmt(x)}
                          {red !== undefined && (
                            <span className="ml-1.5 text-subtle-foreground">
                              {red >= 0 ? `−${red.toFixed(0)}%` : `+${(-red).toFixed(0)}%`}
                            </span>
                          )}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
          <Note>Percentages are the change against the baseline: −55% means 55% lower.</Note>
        </>
      )}
    </div>
  );
}
