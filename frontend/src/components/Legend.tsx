// Colour keys: a row of swatches with labels. `servedLegend` builds one for the cache levels that served an access.

import { servedColor } from "@/lib/colors";
import { servedLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface LegendItem {
  color: string;
  label: string;
}

// Colour keys. `line` draws the swatch as a stroke, for line charts.
export function Legend({ items, line, className }: { items: LegendItem[]; line?: boolean; className?: string }) {
  if (!items.length) return null;
  return (
    <div className={cn("flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted-foreground", className)}>
      {items.map((it) => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <i
            className={line ? "inline-block h-0.5 w-3.5" : "inline-block size-2.5 rounded-xs"}
            style={{ background: it.color }}
          />
          {it.label}
        </span>
      ))}
    </div>
  );
}

// One entry per cache level, plus "missed every level".
export function servedLegend(levels: { name: string }[]): LegendItem[] {
  const items: LegendItem[] = [];
  for (let s = 0; s <= levels.length; s++)
    items.push({ color: servedColor(s, levels.length), label: servedLabel(s, levels) });
  return items;
}
