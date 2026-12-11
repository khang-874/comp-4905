// Where the misses of one operation are, by skip level, for each variant that has a breakdown.

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { Choice } from "@/components/Field";
import { Legend } from "@/components/Legend";
import { Note } from "@/components/StatTable";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { GRID, INK_2 } from "@/lib/colors";
import { fmt } from "@/lib/format";
import type { Source } from "@/features/curves/metrics";
import { perLevelLines } from "./figures";
import { breakdownByKind, breakdownByLevel, breakdownOps, variantColor, type Where } from "./compare";

// `lines`: the per-level chart as one line per variant (the paper's fig:perlevel (b)); it is about locate, so the
// operation is locate whenever the data has it.
export function BreakdownPanel({ sources, where, lines }: { sources: Source[]; where: Where; lines?: boolean }) {
  const ops = breakdownOps(sources, where);
  const [opPick, setOp] = useState("locate");
  const [levelPick, setLevel] = useState(0);
  const op = lines && ops.includes("locate") ? "locate" : ops.includes(opPick) ? opPick : (ops[0] ?? "");
  const { variants, rows, cacheLevels } = breakdownByLevel(sources, { ...where, op }, levelPick);
  const level = Math.min(levelPick, Math.max(cacheLevels.length - 1, 0));
  const kinds = breakdownByKind(sources, { ...where, op }, level);
  const config: ChartConfig = Object.fromEntries(variants.map((v) => [v, { label: v, color: variantColor(v) }]));
  const tick = { fontSize: 11, fill: INK_2 };
  const data = lines
    ? perLevelLines(sources, variants, where.n, cacheLevels[level] ?? "").map((r) => ({ level: r.level, ...r.values }))
    : rows.map((r) => ({ level: r.level, ...Object.fromEntries(r.values) }));

  return (
    <div>
      <h2 className="sr-only">Where the misses are</h2>
      {!rows.length ? (
        <Note>
          No breakdown at this size. Run a sweep at this size on the left; older result files from `make bench` do not
          have one.
        </Note>
      ) : (
        <>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            operation
            {lines ? <b>locate</b> : <Choice value={op} onChange={setOp} options={ops} className="w-28" />}
            misses of
            <Choice
              value={cacheLevels[level] ?? ""}
              onChange={(v) => setLevel(Math.max(cacheLevels.indexOf(v), 0))}
              options={cacheLevels}
              className="w-20"
            />
          </div>
          <div className="mt-0.5 mb-1 text-xs text-muted-foreground">
            Per operation, by skip level (0 holds every point; higher levels are the shortcuts).
          </div>
          {lines ? (
            <ChartContainer config={config} className="aspect-auto h-[260px] w-full" aria-label="Misses by skip level">
              <LineChart data={data} margin={{ left: 0, right: 16, top: 10, bottom: 14 }}>
                <CartesianGrid vertical={false} stroke={GRID} />
                <XAxis
                  dataKey="level"
                  tick={tick}
                  tickLine={false}
                  axisLine={false}
                  label={{ value: "skip level", position: "insideBottom", offset: -8, ...tick }}
                />
                <YAxis tick={tick} tickLine={false} axisLine={false} width={46} tickFormatter={fmt} />
                <ChartTooltip
                  isAnimationActive={false}
                  content={<ChartTooltipContent labelFormatter={(_, p) => `skip level ${p?.[0]?.payload?.level}`} />}
                />
                {variants.map((v) => (
                  <Line
                    key={v}
                    dataKey={v}
                    type="monotone"
                    stroke={variantColor(v)}
                    strokeWidth={2}
                    dot={{ r: 3 }}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ChartContainer>
          ) : (
            <ChartContainer config={config} className="aspect-auto h-[260px] w-full" aria-label="Misses by skip level">
              <BarChart data={data} margin={{ left: 0, right: 16, top: 10, bottom: 14 }} barCategoryGap="12%">
                <CartesianGrid vertical={false} stroke={GRID} />
                <XAxis
                  dataKey="level"
                  tick={tick}
                  tickLine={false}
                  axisLine={false}
                  label={{ value: "skip level", position: "insideBottom", offset: -8, ...tick }}
                />
                <YAxis tick={tick} tickLine={false} axisLine={false} width={46} tickFormatter={fmt} />
                <ChartTooltip
                  isAnimationActive={false}
                  cursor={{ fill: GRID, opacity: 0.4 }}
                  content={
                    <ChartTooltipContent
                      labelFormatter={(_, p) => `skip level ${p?.[0]?.payload?.level}`}
                      formatter={(value, name, item) => (
                        <>
                          <span style={{ color: item.color }}>●</span>
                          <span className="text-muted-foreground">{String(name)}:</span>
                          <b className="ml-auto tabular-nums">{fmt(Number(value))}</b>
                        </>
                      )}
                    />
                  }
                />
                {variants.map((v) => (
                  <Bar key={v} dataKey={v} fill={variantColor(v)} isAnimationActive={false} />
                ))}
              </BarChart>
            </ChartContainer>
          )}
          <Legend className="pt-1" items={variants.map((v) => ({ color: variantColor(v), label: v }))} />
          <Table className="mt-2 w-auto text-xs tabular-nums">
            <TableHeader>
              <TableRow>
                <TableHead className="h-auto py-0.5 pl-0">variant</TableHead>
                <TableHead className="h-auto py-0.5 text-right">internal nodes</TableHead>
                <TableHead className="h-auto py-0.5 text-right">leaves</TableHead>
                <TableHead className="h-auto py-0.5 text-right">total</TableHead>
                <TableHead className="h-auto py-0.5 text-right">distinct blocks</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {kinds.map((k) => (
                <TableRow key={k.variant}>
                  <TableCell className="py-0.5 pl-0">{k.variant}</TableCell>
                  <TableCell className="py-0.5 text-right">{fmt(k.internal)}</TableCell>
                  <TableCell className="py-0.5 text-right">{fmt(k.leaf)}</TableCell>
                  <TableCell className="py-0.5 text-right">{fmt(k.total)}</TableCell>
                  <TableCell className="py-0.5 text-right">{fmt(k.distinctBlocks)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Note>
            Misses per operation, counted per access (the same figures as the breakdown mode of sqt_bench). “Distinct
            blocks” is how many 64-byte blocks one operation touches.
          </Note>
        </>
      )}
    </div>
  );
}
