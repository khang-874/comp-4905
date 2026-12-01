// Quadtree tab sidebar, section 2: the operations to run and trace on the built tree.

import { Choice, Field, NumberInput } from "@/components/Field";
import { Button } from "@/components/ui/button";
import { useStore } from "@/state/store";
import { SectionTitle } from "./Sidebar";

export function OperationsSection() {
  const form = useStore((s) => s.opForm);
  const set = useStore((s) => s.setOpForm);
  const canRun = useStore((s) => !!s.tree && !s.running);
  const run = useStore((s) => s.run);
  const { op } = form;
  return (
    <>
      <SectionTitle>2 · Operations to trace</SectionTitle>
      <Field label="Operation">
        <Choice
          value={op}
          onChange={(op) => set({ op })}
          options={[
            ["locate", "point location"],
            ["insert", "insert"],
            ["erase", "delete"],
            ["range", "approximate range (box)"],
            ["range_ball", "approximate range (ball)"],
            ["range_critical", "approximate range (ball, critical squares)"],
            ["nn", "approximate nearest neighbour"],
          ]}
        />
      </Field>
      {op !== "insert" && op !== "erase" && (
        <Field label="Query points">
          <Choice
            value={form.query_mode}
            onChange={(query_mode) => set({ query_mode })}
            options={[
              ["uniform", "uniform over the domain"],
              ["data", "at stored points"],
            ]}
          />
        </Field>
      )}
      <Field label="How many">
        <NumberInput value={form.count} min={1} max={100000} onChange={(count) => set({ count })} />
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
      <Field label="Seed">
        <NumberInput value={form.op_seed} min={0} max={1e9} onChange={(op_seed) => set({ op_seed })} />
      </Field>
      <Button size="sm" disabled={!canRun} onClick={run}>
        Run operations
      </Button>
    </>
  );
}
