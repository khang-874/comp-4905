// Quadtree tab sidebar, section 1: build the tree.

import { Choice, Field } from "@/components/Field";
import { PointsSlider } from "@/components/PointsSlider";
import { Button } from "@/components/ui/button";
import { useStore } from "@/state/store";
import { SectionTitle } from "./Sidebar";

export function BuildSection() {
  const m = useStore((s) => s.machine)!;
  const form = useStore((s) => s.buildForm);
  const set = useStore((s) => s.setBuildForm);
  const building = useStore((s) => s.building);
  const buildTree = useStore((s) => s.buildTree);
  return (
    <>
      <SectionTitle>1 · Tree</SectionTitle>
      <Field label="Points">
        <PointsSlider value={form.n} onChange={(n) => set({ n })} />
      </Field>
      <Field label="Distribution">
        <Choice value={form.dist} onChange={(dist) => set({ dist })} options={m.distributions} />
      </Field>
      <Button size="sm" disabled={building} onClick={buildTree}>
        Build tree
      </Button>
    </>
  );
}
