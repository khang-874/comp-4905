// The tower-layout view: the same tree and the same query as two variants, one above the other. See layoutView.ts.

import { useEffect, useState } from "react";
import { Choice, Field, NumberInput } from "@/components/Field";
import { ErrorText } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { MAX_POINTS, useLayout } from "@/state/layoutCompare";
import { useStore } from "@/state/store";
import { LayoutView, type ColorBy } from "./LayoutView";

export function LayoutCompare({ className }: { className?: string }) {
  const machine = useStore((s) => s.machine);
  const form = useLayout((s) => s.form);
  const setForm = useLayout((s) => s.setForm);
  const sides = useLayout((s) => s.sides);
  const loading = useLayout((s) => s.loading);
  const error = useLayout((s) => s.error);
  const load = useLayout((s) => s.load);
  const [colorBy, setColorBy] = useState<ColorBy>("none");

  // The first time the view opens, show something.
  useEffect(() => {
    const s = useLayout.getState();
    if (!s.sides.length && !s.loading) void s.load();
  }, []);

  return (
    <div className={`flex min-h-0 flex-col gap-2 ${className ?? ""}`}>
      <div className="rounded-md border bg-card px-2.5 py-1.5 text-sm">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(210px,1fr))] gap-x-4">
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
          <Field label="Colour by">
            <Choice
              value={colorBy}
              onChange={(c) => setColorBy(c as ColorBy)}
              options={[
                ["none", "none (plain)"],
                ["level", "skip level"],
                ["tower", "tower (cell)"],
              ]}
            />
          </Field>
          <div className="flex items-center gap-2">
            <Button size="sm" disabled={loading} onClick={load}>
              {loading ? "Loading…" : "Load"}
            </Button>
            <span className="text-xs text-muted-foreground">
              Builds both trees on the server; the Quadtree tab's tree is rebuilt afterwards.
            </span>
          </div>
        </div>
        <ErrorText>{error}</ErrorText>
        <p className="pt-1 text-xs text-muted-foreground">
          One cell is one cache line; the stripes in it are the nodes in the line, at their place in it. Scroll to zoom,
          drag to pan, double-click to fit.
        </p>
      </div>
      <div className="grid min-h-0 flex-1 grid-rows-2 gap-2">
        <LayoutView side={sides[0]} title="Baseline" colorBy={colorBy} className="min-h-0" />
        <LayoutView side={sides[1]} title={sides[1]?.variant ?? form.variant} colorBy={colorBy} className="min-h-0" />
      </div>
    </div>
  );
}
