// Quadtree tab sidebar, section 2: the one operation to run and trace on the built tree, and where it happens.

import { Choice, Field, NumberInput } from "@/components/Field";
import { Button } from "@/components/ui/button";
import { useStore } from "@/state/store";
import { SectionTitle } from "./Sidebar";

export function QuerySection() {
  const form = useStore((s) => s.opForm);
  const set = useStore((s) => s.setOpForm);
  const canRun = useStore((s) => !!s.tree && !s.running);
  const run = useStore((s) => s.run);
  const { op } = form;
  return (
    <>
      <SectionTitle>2 · Query</SectionTitle>
      <Field label="Query">
        <Choice
          value={op}
          onChange={(op) => set({ op })}
          options={[
            ["locate", "locate a point"],
            ["nn", "nearest neighbour (approximate)"],
            ["range", "range, box (approximate)"],
            ["range_ball", "range, ball (approximate)"],
            ["range_critical", "range, ball, critical squares"],
            ["insert", "insert a point"],
            ["erase", "delete a point"],
          ]}
        />
      </Field>
      <Field label="At x">
        <NumberInput value={form.x} min={0} max={0.999999} step={0.05} onChange={(x) => set({ x })} />
      </Field>
      <Field label="At y">
        <NumberInput value={form.y} min={0} max={0.999999} step={0.05} onChange={(y) => set({ y })} />
      </Field>
      {(op.startsWith("range") || op === "nn") && (
        <Field label="Epsilon">
          <NumberInput value={form.eps} min={0} max={10} step={0.05} onChange={(eps) => set({ eps })} />
        </Field>
      )}
      {op.startsWith("range") && (
        <Field label="Range side">
          <NumberInput
            value={form.range_frac}
            min={0.0001}
            max={1}
            step={0.01}
            onChange={(range_frac) => set({ range_frac })}
          />
        </Field>
      )}
      <Button size="sm" className="mt-1" disabled={!canRun} onClick={run}>
        Run query
      </Button>
    </>
  );
}
