// The sweep request: which sizes, distributions and allocators to run.

import { useState } from "react";
import { api, type Machine, type ResultDoc } from "@/api/client";
import { TextInput } from "@/components/Field";
import { Note } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { fmtN } from "@/lib/format";
import { AddSize, Chips, OneOf, Row } from "@/components/Chips";
import { offered, PAPER_SWEEP_QUICK } from "@/features/compare/paperPresets";

const SIZES = ["100", "300", "1000", "3000", "10000", "30000", "100000", "300000", "1000000", "3000000", "10000000"];

const list = (s: string) =>
  s
    .split(",")
    .map((v) => Number(v.trim()))
    .filter((v) => v > 0);

export function SweepForm({ machine: m, onResult }: { machine: Machine; onResult(doc: ResultDoc): void }) {
  const [options, setOptions] = useState(SIZES);
  const [seeds, setSeeds] = useState(1);
  const [dim, setDim] = useState(2);
  const [sizes, setSizes] = useState(["1000", "3000", "10000", "30000", "100000"]);
  const [dists, setDists] = useState(["uniform"]);
  const [allocs, setAllocs] = useState(["malloc"]);
  const variantNames = m.variants ?? ["baseline"];
  const [variants, setVariants] = useState(["baseline"]);
  const [ops, setOps] = useState(m.operations.slice(0, 1));
  const [Bs, setBs] = useState("64,4096");
  const [Ms, setMs] = useState("32768");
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
          dim,
          ns: sizes.map(Number).sort((a, b) => a - b),
          dists,
          allocs: ownMemory ? ["arena"] : allocs,
          variants,
          ops,
          // Always recorded; the update measurement is of locate, so the server refuses it without that operation.
          breakdown: true,
          churn: dim === 2 && ops.includes("locate") ? [0, 0.1, 0.25, 0.5, 1, 2] : [],
          Bs: list(Bs),
          Ms: list(Ms),
          hardware: dim === 2, // 3D runs are simulated only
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

  // Tick the report's choices (paperPresets.ts) on the form. It does not run them: the reader presses Run sweep.
  const choosePaper = () => {
    const p = PAPER_SWEEP_QUICK;
    setOptions((o) => [...new Set([...o, ...p.sizes])].sort((a, b) => Number(a) - Number(b)));
    setDim(p.dim);
    setSizes(p.sizes);
    setDists(offered(p.dists, m.distributions));
    setVariants(offered(p.variants, variantNames));
    setOps(offered(p.ops, m.operations));
    setSeeds(p.seeds);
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
        <Row label="Dimension">
          <div className="flex items-center gap-2">
            <OneOf options={[2, 3]} value={dim} onChange={setDim} />
            {dim === 3 && <span className="text-xs text-muted-foreground">simulated misses only, no counters</span>}
          </div>
        </Row>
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
      <Note className="mt-2">
        A 2D sweep also measures hardware counters, records where the misses come from and, when locate is among the
        operations, the cost of updates (slow for large n). A 3D sweep records the simulated misses and where they come
        from.
      </Note>
      <div className="mt-2 flex flex-wrap items-center gap-2.5">
        <Button size="sm" disabled={busy || !variants.length || !ops.length || !sizes.length} onClick={go}>
          Run sweep
        </Button>
        <Button size="sm" variant="outline" disabled={busy} onClick={choosePaper}>
          Paper settings (quick)
        </Button>
        <Note className="mt-0">{msg}</Note>
      </div>
    </div>
  );
}
