// Quadtree tab sidebar, section 1: build the tree.

import { Choice, Field, NumberInput } from "@/components/Field";
import { PointsSlider } from "@/components/PointsSlider";
import { StatTable } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { useStore } from "@/state/store";
import { SectionTitle } from "./Sidebar";

export function BuildSection() {
  const m = useStore((s) => s.machine)!;
  const form = useStore((s) => s.buildForm);
  const set = useStore((s) => s.setBuildForm);
  const building = useStore((s) => s.building);
  const buildTree = useStore((s) => s.buildTree);
  const b = useStore((s) => s.build);
  const tree = useStore((s) => s.tree);
  return (
    <>
      <SectionTitle>1 · Tree</SectionTitle>
      <Field label="Points">
        <PointsSlider value={form.n} onChange={(n) => set({ n })} />
      </Field>
      <Field label="Distribution">
        <Choice value={form.dist} onChange={(dist) => set({ dist })} options={m.distributions} />
      </Field>
      <Field label="Tree">
        <Choice
          value={form.variant}
          onChange={(variant) => set({ variant })}
          options={[
            ["baseline", "baseline (64 B nodes)"],
            ["compact32", "compact32 (32 B nodes)"],
            ["tower32", "tower32 (compact32, towers together)"],
          ]}
        />
      </Field>
      <Field label="Node placement">
        <Choice
          value={form.alloc}
          onChange={(alloc) => set({ alloc })}
          options={
            form.variant === "baseline"
              ? [
                  ["malloc", "malloc (system heap)"],
                  ["arena", "arena (allocation order)"],
                  ["scatter", "scatter (random placement)"],
                ]
              : [["arena", "own pools (arena)"]]
          }
        />
      </Field>
      <Field label="Seed">
        <NumberInput value={form.seed} min={0} max={1e9} onChange={(seed) => set({ seed })} />
      </Field>
      <Button size="sm" disabled={building} onClick={buildTree}>
        Build tree
      </Button>
      {b && tree && (
        <StatTable
          rows={[
            ["Distinct points", b.points.toLocaleString()],
            ["Skip levels", tree.levels],
            [
              "Nodes (all levels)",
              `${tree.id.length.toLocaleString()} × ${tree.node_bytes === tree.leaf_bytes ? `${tree.node_bytes} B` : `${tree.node_bytes} B / ${tree.leaf_bytes} B leaf`}`,
            ],
            ["Level-0 depth, mean / max", `${b.mean_depth0.toFixed(1)} / ${b.max_depth0}`],
          ]}
        />
      )}
    </>
  );
}
