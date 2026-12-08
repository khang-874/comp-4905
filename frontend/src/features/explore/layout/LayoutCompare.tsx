// The tower-layout view: the same tree and the same query as two variants, one above the other. See layoutView.ts.

import { useEffect, useMemo, type ReactNode } from "react";
import { Choice, Field, NumberInput } from "@/components/Field";
import { ErrorText } from "@/components/StatTable";
import { SectionTitle } from "@/features/explore/sidebar/Sidebar";
import { Button } from "@/components/ui/button";
import { MAX_POINTS, useLayout } from "@/state/layoutCompare";
import { useStore } from "@/state/store";
import { IDLE, INK, PATH, levelColor } from "@/lib/colors";
import { LayoutView } from "./LayoutView";
import { jumpStats, lineGrid, queryLines } from "./layoutView";

interface SideStats {
  lines: number;
  reads: number;
  missed: number;
  far: number;
  moves: number;
  hit: boolean;
}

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
  const stats = useMemo<SideStats[]>(
    () =>
      sides.map((s) => {
        const block = s.sim.levels[0].block;
        const grid = lineGrid(s.tree, block);
        const q = queryLines(grid, s.trace, s.sim, s.trace.ops[0]);
        const j = jumpStats(q.visits, block);
        return {
          lines: grid.lines.length,
          reads: q.visits.length,
          missed: q.missed,
          far: j.far,
          moves: j.moves,
          hit: q.visits.some((v) => v.served === 0),
        };
      }),
    [sides],
  );

  return (
    <div className={`flex min-h-0 gap-2 ${className ?? ""}`}>
      <aside className="h-full w-[330px] shrink-0 overflow-y-auto rounded-md border bg-card px-3.5 py-3 text-sm">
        <SectionTitle>1 · Tree</SectionTitle>
        <Field label="Points (≤ 1,000)">
          <NumberInput value={form.n} min={10} max={MAX_POINTS} onChange={(n) => setForm({ n })} />
        </Field>
        <Field label="Distribution">
          <Choice value={form.dist} onChange={(dist) => setForm({ dist })} options={machine?.distributions ?? []} />
        </Field>
        <Field label="Seed">
          <NumberInput value={form.seed} min={0} max={1e9} onChange={(seed) => setForm({ seed })} />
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

        <SectionTitle>2 · Query</SectionTitle>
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
        <Button size="sm" className="mt-1" disabled={loading} onClick={load}>
          {loading ? "Loading…" : "Load"}
        </Button>
        <ErrorText>{error}</ErrorText>

        {stats.length > 0 && (
          <>
            <SectionTitle>3 · The query in each layout</SectionTitle>
            <table className="w-full border-collapse text-xs text-muted-foreground">
              <thead>
                <tr>
                  <th />
                  {sides.map((s) => (
                    <th key={s.variant} className="py-px text-right font-semibold text-foreground">
                      {s.variant}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    ["Cache lines in the tree", (t: SideStats) => t.lines.toLocaleString()],
                    ["Lines the query reads", (t: SideStats) => t.reads],
                    [`Missed ${sides[0].sim.levels[0].name}`, (t: SideStats) => t.missed],
                    ["Moves over 4 KiB", (t: SideStats) => `${t.far} of ${t.moves}`],
                  ] as [string, (t: SideStats) => ReactNode][]
                ).map(([label, value]) => (
                  <tr key={label}>
                    <td className="py-px">{label}</td>
                    {stats.map((t, i) => (
                      <td key={i} className="py-px text-right text-foreground tabular-nums">
                        {value(t)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}

        {levels > 0 && (
          <>
            <SectionTitle>Key</SectionTitle>
            <Key levels={levels} missed={sides[0].sim.levels[0].name} hit={stats.some((t) => t.hit)} />
          </>
        )}

        <SectionTitle>How to read it</SectionTitle>
        <div className="space-y-1.5 text-xs text-muted-foreground">
          <p>
            Each square is one 64 B cache line, in address order, left to right then down. Its colour is the skip level
            of the nodes in it (level 0 holds every point, the top level the fewest); stripes are several nodes sharing
            the line.
          </p>
          <p>
            Orange outlines mark the lines the query reads, numbered in reading order and joined by a path. A long jump
            lands in a different part of memory, so it is likely to miss. A layout that keeps the copies of a cell next
            to each other (tower32) makes the path shorter.
          </p>
          <p>
            Load builds both trees on the server (the Quadtree tab's tree is rebuilt afterwards). Scroll to zoom, drag
            to pan, double-click to fit.
          </p>
        </div>
      </aside>
      <div className="grid min-h-0 min-w-0 flex-1 grid-rows-2 gap-2">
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
    <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">
      <span className="inline-flex flex-wrap items-center gap-1.5">
        Skip level 0
        {Array.from({ length: levels }, (_, l) => (
          <i
            key={l}
            title={`skip level ${l}`}
            className="inline-block size-2.5 rounded-xs"
            style={{ background: levelColor(l, levels) }}
          />
        ))}
        {levels - 1}
      </span>
      {swatch(IDLE, "unused bytes in a line")}
      {swatch(PATH, `line the query reads, missed ${missed}`)}
      {/* A hit only happens when the build left the line in the cache, so most runs have none. */}
      {hit && swatch(INK, "line the query reads, hit")}
    </div>
  );
}
