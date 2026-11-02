// The sweep request: which sizes, distributions and allocators to run.

import { useState, type ReactNode } from "react";
import { api, type Machine, type ResultDoc } from "@/api/client";
import { TextInput } from "@/components/Field";
import { Note } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

const list = (s: string) =>
  s
    .split(",")
    .map((v) => Number(v.trim()))
    .filter((v) => v > 0);

function Check(props: { checked: boolean; onChange(checked: boolean): void; children: ReactNode }) {
  return (
    <label className="inline-flex items-center gap-1.5">
      <Checkbox checked={props.checked} onCheckedChange={(c) => props.onChange(c === true)} />
      {props.children}
    </label>
  );
}

function Checks(props: { names: string[]; value: string[]; onChange(value: string[]): void }) {
  return (
    <div className="flex flex-wrap gap-x-2.5 gap-y-0.5">
      {props.names.map((n) => (
        <Check
          key={n}
          checked={props.value.includes(n)}
          // Kept in the order the server lists them.
          onChange={(c) => props.onChange(props.names.filter((x) => (x === n ? c : props.value.includes(x))))}
        >
          {n}
        </Check>
      ))}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="my-1 grid grid-cols-[96px_1fr] items-center gap-1.5">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

export function SweepForm({ machine: m, onResult }: { machine: Machine; onResult(doc: ResultDoc): void }) {
  const [ns, setNs] = useState("1000,3000,10000,30000,100000");
  const [dists, setDists] = useState(["uniform"]);
  const [allocs, setAllocs] = useState(["malloc"]);
  const variantNames = m.variants ?? ["baseline"];
  const [variants, setVariants] = useState(["baseline"]);
  const [ops, setOps] = useState(m.operations.slice(0, 1));
  const [breakdown, setBreakdown] = useState(false);
  const [churn, setChurn] = useState(false);
  const [Bs, setBs] = useState("64,4096");
  const [Ms, setMs] = useState("32768");
  const [label, setLabel] = useState("");
  const [hardware, setHardware] = useState(true);
  const [save, setSave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  // Variants other than the baseline keep their nodes in their own pools: placement is "arena" for the whole sweep.
  const ownMemory = variants.some((v) => v !== "baseline");

  const go = async () => {
    setBusy(true);
    setMsg("Running… large point counts with hardware counters can take a minute.");
    try {
      const doc = await api.sweep({
        ns: list(ns),
        dists,
        allocs: ownMemory ? ["arena"] : allocs,
        variants,
        ops,
        breakdown,
        churn: churn ? [0, 0.1, 0.25, 0.5, 1, 2] : [],
        Bs: list(Bs),
        Ms: list(Ms),
        hardware,
        save,
        label,
        queries: 100000,
        sim_queries: 20000,
      });
      const hwErr = doc.runs.find((r) => r.hw?.error)?.hw?.error;
      setMsg(hwErr ? `Hardware counters unavailable: ${hwErr}` : "");
      onResult(doc);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-x-4.5 gap-y-1 rounded-md border bg-card px-3 py-2.5">
      <Row label="Point counts">
        <TextInput value={ns} onChange={setNs} />
      </Row>
      <Row label="Variants">
        <Checks names={variantNames} value={variants} onChange={setVariants} />
      </Row>
      <Row label="Operations">
        <Checks names={m.operations} value={ops} onChange={setOps} />
      </Row>
      <Row label="Distributions">
        <Checks names={m.distributions} value={dists} onChange={setDists} />
      </Row>
      <Row label="Node placement">
        {ownMemory ? (
          <span className="text-xs text-muted-foreground">arena (the other variants manage their own memory)</span>
        ) : (
          <Checks names={m.allocators} value={allocs} onChange={setAllocs} />
        )}
      </Row>
      <Row label="Ideal B (bytes)">
        <TextInput value={Bs} onChange={setBs} />
      </Row>
      <Row label="Ideal M (bytes)">
        <TextInput value={Ms} onChange={setMs} />
      </Row>
      <Row label="Label">
        <TextInput value={label} onChange={setLabel} />
      </Row>
      <div className="col-span-full mt-1.5 flex flex-wrap items-center gap-2.5">
        <Button size="sm" disabled={busy || !variants.length || !ops.length} onClick={go}>
          Run sweep
        </Button>
        <Check checked={hardware} onChange={setHardware}>
          measure hardware counters on the server machine
        </Check>
        <Check checked={breakdown} onChange={setBreakdown}>
          record where the misses come from
        </Check>
        <Check checked={churn} onChange={setChurn}>
          measure the cost of updates (needs locate; slow for large n)
        </Check>
        <Check checked={save} onChange={setSave}>
          save to results/
        </Check>
        <Note className="mt-0">{msg}</Note>
      </div>
    </div>
  );
}
