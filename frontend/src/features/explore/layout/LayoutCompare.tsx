// The tower-layout view: the same tree and the same query as two variants, one above the other. See layoutView.ts.

import { useEffect, useMemo } from "react";
import { Choice, Field, NumberInput } from "@/components/Field";
import { ErrorText } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { MAX_POINTS, useLayout } from "@/state/layoutCompare";
import { useStore } from "@/state/store";
import { IDLE, INK, PATH, levelColor } from "@/lib/colors";
import { LayoutView } from "./LayoutView";
import { lineGrid, queryLines } from "./layoutView";

export function LayoutCompare({ className }: { className?: string }) {
  const machine = useStore((s) => s.machine);
  const form = useLayout((s) => s.form);
  const setForm = useLayout((s) => s.setForm);
  const sides = useLayout((s) => s.sides);
  const loading = useLayout((s) => s.loading);
  const error = useLayout((s) => s.error);
  const load = useLayout((s) => s.load);

  // The first time the view opens, show something.
  useEffect(() => {
    const s = useLayout.getState();
    if (!s.sides.length && !s.loading) void s.load();
  }, []);

  const levels = sides[0]?.tree.levels ?? 0;
  const anyHit = useMemo(
    () =>
      sides.some((s) =>
        queryLines(lineGrid(s.tree, s.sim.levels[0].block), s.trace, s.sim, s.trace.ops[0]).visits.some(
          (v) => v.served === 0,
        ),
      ),
    [sides],
  );

  return (
    <div className={`flex min-h-0 flex-col gap-2 ${className ?? ""}`}>
      <div className="rounded-md border bg-card px-2.5 py-1.5 text-sm">
        <div className="flex items-center gap-3">
          <div className="grid min-w-0 flex-1 grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-4">
            <Field label="Points (up to 1,000)">
              <NumberInput value={form.n} min={10} max={MAX_POINTS} onChange={(n) => setForm({ n })} />
            </Field>
            <Field label="Distribution">
              <Choice value={form.dist} onChange={(dist) => setForm({ dist })} options={machine?.distributions ?? []} />
            </Field>
            <Field label="Seed">
              <NumberInput value={form.seed} min={0} max={1e9} onChange={(seed) => setForm({ seed })} />
            </Field>
            <Field label="Query">
              <Choice
                value={form.op}
                onChange={(op) => setForm({ op })}
                options={[
                  ["locate", "locate a point"],
                  ["nn", "nearest neighbour"],
                  ["range", "range (box)"],
                ]}
              />
            </Field>
            <Field label="At x">
              <NumberInput value={form.x} min={0} max={0.999999} step={0.01} onChange={(x) => setForm({ x })} />
            </Field>
            <Field label="At y">
              <NumberInput value={form.y} min={0} max={0.999999} step={0.01} onChange={(y) => setForm({ y })} />
            </Field>
            <Field label="Compare with">
              <Choice
                value={form.variant}
                onChange={(variant) => setForm({ variant })}
                options={[
                  ["tower32", "tower32"],
                  ["compact32", "compact32 (insertion order)"],
                ]}
              />
            </Field>
            <Field label="Baseline">
              <Choice
                value={form.baselineAlloc}
                onChange={(baselineAlloc) => setForm({ baselineAlloc })}
                options={[
                  ["arena", "arena (allocation order)"],
                  ["malloc", "malloc (system heap)"],
                  ["scatter", "scatter (random)"],
                ]}
              />
            </Field>
          </div>
          <Button size="sm" className="h-7 shrink-0" disabled={loading} onClick={load}>
            {loading ? "Loading…" : "Load"}
          </Button>
        </div>
        <ErrorText>{error}</ErrorText>
        {levels > 0 && <Key levels={levels} missed={sides[0].sim.levels[0].name} hit={anyHit} />}
        <div className="space-y-0.5 pt-1 text-xs text-muted-foreground">
          <p>
            <b>Reading the picture.</b> Each square is one 64 B cache line, in address order, left to right then down.
            Its colour is the skip level of the nodes in it; stripes are several nodes sharing the line.
          </p>
          <p>
            <b>The query.</b> Orange outlines mark the lines it reads, numbered in reading order and joined by a path. A
            long jump lands in a different part of memory, so it is likely to miss. A layout that keeps the copies of a
            cell next to each other (tower32) makes the path shorter.
          </p>
          <p>
            <b>Controls.</b> Load builds both trees on the server (the Quadtree tab's tree is rebuilt afterwards).
            Scroll to zoom, drag to pan, double-click to fit.
          </p>
        </div>
      </div>
      <div className="grid min-h-0 flex-1 grid-rows-2 gap-2">
        <LayoutView side={sides[0]} title="Baseline" className="min-h-0" />
        <LayoutView side={sides[1]} title={sides[1]?.variant ?? form.variant} className="min-h-0" />
      </div>
    </div>
  );
}

// The colours both pictures share: one square per skip level, from level 0 (every point, palest) to the top level, the
// bytes of a line that no node uses, and the outlines of the lines the query reads.
function Key({ levels, missed, hit }: { levels: number; missed: string; hit: boolean }) {
  const swatch = (color: string, label: string, round = true) => (
    <span key={label} className="inline-flex items-center gap-1.5">
      <i className={`inline-block size-2.5 ${round ? "rounded-xs" : ""}`} style={{ background: color }} />
      {label}
    </span>
  );
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 pt-1 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1.5">
        Skip level 0 (every point)
        {Array.from({ length: levels }, (_, l) => (
          <i
            key={l}
            title={`skip level ${l}`}
            className="inline-block size-2.5 rounded-xs"
            style={{ background: levelColor(l, levels) }}
          />
        ))}
        {levels - 1} (top)
      </span>
      {swatch(IDLE, "unused bytes in a line")}
      {swatch(PATH, `line the query reads, missed ${missed}`)}
      {/* A hit only happens when the build left the line in the cache, so most runs have none. */}
      {hit && swatch(INK, "line the query reads, hit")}
    </div>
  );
}
