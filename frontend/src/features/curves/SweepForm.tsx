// The sweep request: which sizes, distributions and allocators to run.

import { useState, type ReactNode } from "react";
import { api, type Machine, type ResultDoc } from "@/api/client";
import { TextInput } from "@/components/Field";
import { Note } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { fmtN } from "@/lib/format";
import { parseCount } from "./sizes";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

const SIZES = ["100", "300", "1000", "3000", "10000", "30000", "100000", "300000", "1000000", "3000000", "10000000"];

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

// Each choice is a button that is pressed when chosen. Kept in the order the server lists them.
function Chips(props: {
  names: string[];
  value: string[];
  onChange(value: string[]): void;
  text?(name: string): string;
}) {
  return (
    <ToggleGroup
      type="multiple"
      variant="outline"
      size="sm"
      spacing={1}
      className="flex-wrap gap-1"
      value={props.value}
      onValueChange={(v) => props.onChange(props.names.filter((n) => v.includes(n)))}
    >
      {props.names.map((n) => (
        <ToggleGroupItem
          key={n}
          value={n}
          className="h-6 min-w-0 px-2 text-xs data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
        >
          {props.text ? props.text(n) : n}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

// A "+" button that asks for one more point count.
function AddSize({ onAdd }: { onAdd(n: number): void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const n = parseCount(text);
  const add = () => {
    if (n === undefined) return;
    onAdd(n);
    setText("");
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-6 px-2 text-xs" aria-label="Add a point count">
          +
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-56 p-2">
        <form
          className="flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Input
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="e.g. 250000 or 250k"
            className="h-7 text-sm"
          />
          <Button type="submit" size="sm" className="h-7" disabled={n === undefined}>
            Add
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  );
}

// Exactly one of a few numbers.
function OneOf(props: { options: number[]; value: number; onChange(value: number): void }) {
  return (
    <ToggleGroup
      type="single"
      variant="outline"
      size="sm"
      spacing={1}
      value={String(props.value)}
      // Pressing the chosen one again would clear it; keep it.
      onValueChange={(v) => v && props.onChange(Number(v))}
    >
      {props.options.map((k) => (
        <ToggleGroupItem
          key={k}
          value={String(k)}
          className="h-6 min-w-0 px-2 text-xs data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
        >
          {k}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="my-0.5 grid grid-cols-[110px_1fr] items-start gap-1.5">
      <span className="pt-0.5 text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

export function SweepForm({ machine: m, onResult }: { machine: Machine; onResult(doc: ResultDoc): void }) {
  const [options, setOptions] = useState(SIZES);
  const [seeds, setSeeds] = useState(1);
  const [sizes, setSizes] = useState(["1000", "3000", "10000", "30000", "100000"]);
  const [dists, setDists] = useState(["uniform"]);
  const [allocs, setAllocs] = useState(["malloc"]);
  const variantNames = m.variants ?? ["baseline"];
  const [variants, setVariants] = useState(["baseline"]);
  const [ops, setOps] = useState(m.operations.slice(0, 1));
  const [breakdown, setBreakdown] = useState(false);
  const [churn, setChurn] = useState(false);
  const [Bs, setBs] = useState("64,4096");
  const [Ms, setMs] = useState("32768");
  const [hardware, setHardware] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  // Variants other than the baseline keep their nodes in their own pools: placement is "arena" for the whole sweep.
  const ownMemory = variants.some((v) => v !== "baseline");

  const go = async () => {
    setBusy(true);
    // One sweep per seed; the runs are put together into one result set, and the charts average them.
    let merged: ResultDoc | undefined;
    try {
      for (let seed = 1; seed <= seeds; seed++) {
        setMsg(
          seeds > 1
            ? `Running seed ${seed} of ${seeds}… large point counts with hardware counters can take a minute each.`
            : "Running… large point counts with hardware counters can take a minute.",
        );
        const doc = await api.sweep({
          ns: sizes.map(Number).sort((a, b) => a - b),
          dists,
          allocs: ownMemory ? ["arena"] : allocs,
          variants,
          ops,
          breakdown,
          churn: churn ? [0, 0.1, 0.25, 0.5, 1, 2] : [],
          Bs: list(Bs),
          Ms: list(Ms),
          hardware,
          queries: 100000,
          sim_queries: 20000,
          seed,
        });
        merged = merged ? { ...merged, runs: [...merged.runs, ...doc.runs] } : doc;
      }
      const hwErr = merged?.runs.find((r) => r.hw?.error)?.hw?.error;
      setMsg(hwErr ? `Hardware counters unavailable: ${hwErr}` : "");
    } catch (e) {
      const done = merged ? ` The seeds that finished (${merged.runs.length} runs) are shown.` : "";
      setMsg((e instanceof Error ? e.message : String(e)) + done);
    } finally {
      if (merged) onResult(merged);
      setBusy(false);
    }
  };

  return (
    <div className="rounded-md border bg-card px-3 py-2">
      <div className="flex flex-wrap gap-x-6">
        <div>
          <Row label="Point counts">
            <div className="flex flex-wrap items-center gap-1">
              <Chips names={options} value={sizes} onChange={setSizes} text={(n) => fmtN(Number(n))} />
              <AddSize
                onAdd={(n) => {
                  const id = String(n);
                  setOptions((o) => (o.includes(id) ? o : [...o, id].sort((a, b) => Number(a) - Number(b))));
                  setSizes((c) => (c.includes(id) ? c : [...c, id]));
                }}
              />
            </div>
          </Row>
        </div>
        <Row label="Variants">
          <Chips names={variantNames} value={variants} onChange={setVariants} />
        </Row>
        <Row label="Operations">
          <Chips names={m.operations} value={ops} onChange={setOps} />
        </Row>
        <Row label="Distributions">
          <Chips names={m.distributions} value={dists} onChange={setDists} />
        </Row>
        {/* The other variants keep their nodes in their own pools, so placement only applies to the baseline. */}
        {!ownMemory && (
          <Row label="Node placement">
            <Chips names={m.allocators} value={allocs} onChange={setAllocs} />
          </Row>
        )}
        <Row label="Ideal B (bytes)">
          <TextInput value={Bs} onChange={setBs} />
        </Row>
        <Row label="Ideal M (bytes)">
          <TextInput value={Ms} onChange={setMs} />
        </Row>
        <Row label="Seeds">
          <div className="flex items-center gap-2">
            <OneOf options={[1, 3, 5, 10]} value={seeds} onChange={setSeeds} />
            <span className="text-xs text-muted-foreground">
              {seeds > 1 ? `runs everything ${seeds} times; charts show mean ± sd` : "1 run per point"}
            </span>
          </div>
        </Row>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
        <Check checked={hardware} onChange={setHardware}>
          measure hardware counters on the server machine
        </Check>
        <Check checked={breakdown} onChange={setBreakdown}>
          record where the misses come from
        </Check>
        <Check checked={churn} onChange={setChurn}>
          measure the cost of updates (needs locate; slow for large n)
        </Check>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2.5">
        <Button size="sm" disabled={busy || !variants.length || !ops.length || !sizes.length} onClick={go}>
          Run sweep
        </Button>
        <Note className="mt-0">{msg}</Note>
      </div>
    </div>
  );
}
