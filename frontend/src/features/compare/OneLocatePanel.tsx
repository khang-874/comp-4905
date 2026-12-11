// What one point location reads: the distinct nodes and the distinct 64-byte blocks, per variant, values on the bars
// (the paper's fig:perlevel (a)).

import { useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, LabelList, XAxis, YAxis } from "recharts";
import { Choice } from "@/components/Field";
import { Legend } from "@/components/Legend";
import { Note } from "@/components/StatTable";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import type { Source } from "@/features/curves/metrics";
import { GRID, INK_2, SERIES } from "@/lib/colors";
import { fmt, fmtN } from "@/lib/format";
import { locateSizes, locateVariants, pickSize } from "./figureChoices";
import { oneLocate } from "./figures";

const config: ChartConfig = {
  nodes: { label: "nodes read", color: SERIES[0] },
  blocks: { label: "blocks touched", color: SERIES[1] },
};

// `n` and `variants` come from a paper preset; by hand n is chosen from the sizes in the visible data.
export function OneLocatePanel({
  sources,
  n: nProp,
  variants: variantsProp,
}: {
  sources: Source[];
  n?: number;
  variants?: string[];
}) {
  const sizes = useMemo(() => locateSizes(sources), [sources]);
  const [want, setWant] = useState<number | undefined>(nProp);
  const n = pickSize(want, sizes);
  const variants = useMemo(() => variantsProp ?? locateVariants(sources), [variantsProp, sources]);
  const rows = useMemo(() => (n === undefined ? [] : oneLocate(sources, variants, n)), [sources, variants, n]);
  const drawn = rows.filter((r) => r.nodes !== undefined || r.blocks !== undefined);
  const missing = rows.filter((r) => r.nodes === undefined && r.blocks === undefined).map((r) => r.variant);
  const tick = { fontSize: 11, fill: INK_2 };

  return (
    <div>
      <h2 className="sr-only">Nodes read and blocks touched by one locate</h2>
      {n === undefined || !drawn.length ? (
        <Note>
          No locate with a breakdown at this size in the shown result sets. Run a sweep with the locate operation; older
          result files do not record the distinct nodes and blocks.
        </Note>
      ) : (
        <>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            points
            <Choice
              value={String(n)}
              onChange={(v) => setWant(Number(v))}
              options={sizes.map((x) => [String(x), fmtN(x)] as [string, string])}
              className="w-24"
            />
          </div>
          <div className="mt-0.5 mb-1 text-xs text-muted-foreground">
            Distinct nodes read and distinct 64-byte blocks touched by one locate. Lower is better.
          </div>
          <ChartContainer
            config={config}
            className="aspect-auto h-[260px] w-full"
            aria-label="Nodes and blocks of one locate"
          >
            <BarChart data={drawn} margin={{ left: 0, right: 16, top: 18, bottom: 4 }} barCategoryGap="25%">
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis dataKey="variant" tick={tick} tickLine={false} axisLine={false} />
              <YAxis tick={tick} tickLine={false} axisLine={false} width={46} tickFormatter={fmt} />
              <ChartTooltip
                isAnimationActive={false}
                cursor={{ fill: GRID, opacity: 0.4 }}
                content={<ChartTooltipContent />}
              />
              {(["nodes", "blocks"] as const).map((k) => (
                <Bar key={k} dataKey={k} fill={config[k].color} isAnimationActive={false}>
                  <LabelList
                    dataKey={k}
                    position="top"
                    fontSize={10}
                    fill={INK_2}
                    formatter={(x) => (x == null ? "" : fmt(Number(x)))}
                  />
                </Bar>
              ))}
            </BarChart>
          </ChartContainer>
          <Legend
            className="pt-1"
            items={(["nodes", "blocks"] as const).map((k) => ({
              color: config[k].color!,
              label: String(config[k].label),
            }))}
          />
          {missing.length > 0 && <Note>No breakdown at this size for {missing.join(", ")} (n/a).</Note>}
        </>
      )}
    </div>
  );
}
