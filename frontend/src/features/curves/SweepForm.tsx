// The sweep request (the left card of the Compare variants tab), in three steps as in the Compare with libraries tab: the data (sizes, distributions, dimension,
// seeds), the trees (variants, operations, node placement, ideal cache), and the run (a name, the estimate, the buttons).

import { useEffect, useState } from "react";
import { api, type Machine, type ResultDoc } from "@/api/client";
import { Choice, TextInput } from "@/components/Field";
import { Note } from "@/components/StatTable";
import { Step } from "@/components/Step";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtN } from "@/lib/format";
import { AddSize, Chips, OneOf, Row } from "@/components/Chips";
import {
  offered,
  SWEEP_FIGURES,
  sweepFigureMatches,
  sweepFigureSet,
  sweepFigureSettings,
  type SweepFigure,
} from "@/features/compare/paperPresets";
import {
  defaultSweepName,
  estimateSweepSeconds,
  fmtDuration,
  MAX_RUNS,
  runsPerSeed,
  type SweepPlan,
} from "./sweepPlan";

const SIZES = ["100", "300", "1000", "3000", "10000", "30000", "100000", "300000", "1000000", "3000000", "10000000"];

const list = (s: string) =>
  s
    .split(",")
    .map((v) => Number(v.trim()))
    .filter((v) => v > 0);

export function SweepForm({
  machine: m,
  onResult,
  onShow,
  sets,
}: {
  machine: Machine;
  onResult(doc: ResultDoc, replace?: string): string; // adds a result set (or replaces one added before); returns its name
  onShow(set: string, figure: SweepFigure): void; // show only that set, drawn as the figure
  sets: string[]; // the result sets already loaded
}) {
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
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [figureId, setFigureId] = useState("none");
  const [datasetNames, setDatasetNames] = useState<string[]>([]); // the data sets the server lists
  const [lastRun, setLastRun] = useState<{ figure: string; set: string }>();

  const refreshDatasets = () =>
    api
      .datasets()
      .then((list) => setDatasetNames(list.map((d) => d.name)))
      .catch(() => setDatasetNames([])); // an old server without the endpoint: no data sets
  useEffect(() => void refreshDatasets(), []);

  // Variants other than the baseline keep their nodes in their own pools: placement is "arena" for the whole sweep.
  const ownMemory = variants.some((v) => v !== "baseline");
  const plan: SweepPlan = {
    dim,
    sizes: sizes.map(Number).sort((a, b) => a - b),
    dists,
    allocs: ownMemory ? ["arena"] : allocs,
    variants,
    ops,
    seeds,
  };
  const runs = runsPerSeed(plan);

  // The form no longer is the figure's once any setting changed by hand: forget the figure, and its name so that a
  // changed form never writes into the paper's set.
  const figure = SWEEP_FIGURES.find((f) => f.id === figureId);
  if (
    figure &&
    !sweepFigureMatches({ dim, sizes: plan.sizes, dists, variants, ops, seeds }, figure, {
      dists: m.distributions,
      variants: variantNames,
      ops: m.operations,
    })
  ) {
    // adjusting the component's own state while rendering, which React allows
    setFigureId("none");
    setName((n) => (n === sweepFigureSet(figure) ? "" : n));
  }
  const figureRuns = figure?.requests(datasetNames);

  // The figure's own requests, one by one; each finished request updates the one result set and shows it.
  const goFigure = async (f: SweepFigure) => {
    setBusy(true);
    const label = name.trim() || sweepFigureSet(f);
    const { run } = f.requests(datasetNames);
    let merged: ResultDoc | undefined;
    let set: string | undefined;
    try {
      for (const [i, { group, ...req }] of run.entries()) {
        setMsg(
          `Running ${group}, seed ${req.seed} (${i + 1} of ${run.length})… large point counts with hardware counters can take a minute or more.`,
        );
        const doc = await api.sweep({ ...req, label: `${label} seed ${req.seed}` });
        merged = merged ? { ...merged, runs: [...merged.runs, ...doc.runs] } : { ...doc, label };
        set = onResult(merged, set);
        setLastRun({ figure: f.id, set });
        onShow(set, f);
      }
      const hwErr = merged?.runs.find((r) => r.hw?.error)?.hw?.error;
      setMsg(hwErr ? `Hardware counters unavailable: ${hwErr}` : "");
    } catch (e) {
      const done = merged ? ` The requests that finished (${merged.runs.length} runs) are shown.` : "";
      setMsg((e instanceof Error ? e.message : String(e)) + done);
    } finally {
      setBusy(false);
    }
  };

  const go = async () => {
    if (figure) return goFigure(figure);
    setBusy(true);
    const label = name.trim() || defaultSweepName(new Date()); // one result set per press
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
          ns: plan.sizes,
          dists,
          allocs: plan.allocs,
          variants,
          ops,
          label,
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

  // Put the figure's settings on the form (where the form has a control for them) and name the run. It does not run.
  const choosePaper = (id: string) => {
    setFigureId(id);
    const f = SWEEP_FIGURES.find((x) => x.id === id);
    if (!f) return;
    void refreshDatasets(); // a file fetched since the page loaded
    const p = sweepFigureSettings(f);
    const sz = p.sizes.map(String);
    setOptions((o) => [...new Set([...o, ...sz])].sort((a, b) => Number(a) - Number(b)));
    setDim(p.dim);
    setSizes(sz);
    setDists(offered(p.dists, m.distributions));
    setVariants(offered(p.variants, variantNames));
    setOps(offered(p.ops, m.operations));
    setSeeds(p.seeds);
    setName(sweepFigureSet(f));
  };

  const why = !runs
    ? "Choose at least one of each."
    : runs > MAX_RUNS
      ? `${runs} runs per seed; the server takes at most ${MAX_RUNS}. Choose fewer.`
      : "";

  return (
    <div className="flex flex-col gap-3 text-xs">
      {/* First: choosing a figure fills the steps below with the settings that produced it in the paper. */}
      <div className="flex flex-col border-b pb-3 pl-7">
        <Row label="Reproduce a figure">
          <Choice
            value={figureId}
            onChange={choosePaper}
            options={[["none", "none"], ...SWEEP_FIGURES.map((f): [string, string] => [f.id, f.title])]}
            className="w-full"
          />
        </Row>
        {figure && (
          <>
            <Note className="mt-0">{figure.caption}</Note>
            {!!figureRuns?.missing.length && (
              <Note className="mt-0">
                Not on this server: {figureRuns.missing.join(", ")}. Those groups are left out. Fetch each with{" "}
                {figureRuns.missing.map((f, i) => (
                  <span key={f}>
                    {i > 0 && " and "}
                    <code>docker compose run --rm data {f.replace(/-2m\.csv$/, "")}</code>
                  </span>
                ))}{" "}
                (it writes <code>data/…/{figureRuns.missing[0]}</code>), then choose the figure again.
              </Note>
            )}
            {lastRun?.figure === figure.id && sets.includes(lastRun.set) && (
              <Button
                size="sm"
                variant="outline"
                className="mt-1 self-start"
                disabled={busy}
                onClick={() => onShow(lastRun.set, figure)}
              >
                Show the last run
              </Button>
            )}
          </>
        )}
      </div>
      <Step n={1} title="Data">
        <div className="flex flex-col">
          <Row label="Point counts">
            <Chips
              names={options}
              value={sizes}
              onChange={setSizes}
              text={(n) => fmtN(Number(n))}
              extra={
                <AddSize
                  onAdd={(n) => {
                    const id = String(n);
                    setOptions((o) => (o.includes(id) ? o : [...o, id].sort((a, b) => Number(a) - Number(b))));
                    setSizes((c) => (c.includes(id) ? c : [...c, id]));
                  }}
                />
              }
            />
          </Row>
          <Row label="Distributions">
            <Chips names={m.distributions} value={dists} onChange={setDists} />
          </Row>
          <Row label="Dimension">
            <div className="flex flex-col items-start gap-1">
              <OneOf options={[2, 3]} value={dim} onChange={setDim} />
              {dim === 3 && <span className="text-muted-foreground">simulated misses only, no counters</span>}
            </div>
          </Row>
          <Row label="Repetitions">
            <div className="flex flex-col items-start gap-1">
              <OneOf options={[1, 2, 3, 5, 10]} value={seeds} onChange={setSeeds} />
              <span className="text-muted-foreground">
                {seeds > 1
                  ? `runs everything ${seeds} times, each with new random data; charts show mean ± sd`
                  : "1 run per point"}
              </span>
            </div>
          </Row>
        </div>
      </Step>
      <Step n={2} title="Trees">
        <div className="flex flex-col">
          <Row label="Variants">
            <Chips names={variantNames} value={variants} onChange={setVariants} />
          </Row>
          <Row label="Operations">
            <Chips names={m.operations} value={ops} onChange={setOps} />
          </Row>
          {/* The other variants keep their nodes in their own pools, so placement only applies to the baseline. */}
          {!ownMemory && (
            <Row label="Node placement">
              <Chips names={m.allocators} value={allocs} onChange={setAllocs} />
            </Row>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Row label="Ideal B (bytes)">
              <TextInput value={Bs} onChange={setBs} />
            </Row>
            <Row label="Ideal M (bytes)">
              <TextInput value={Ms} onChange={setMs} />
            </Row>
          </div>
        </div>
      </Step>
      <Step n={3} title="Run">
        <div className="flex flex-wrap items-center gap-2.5">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={defaultSweepName(new Date())}
            aria-label="Name of the sweep"
            className="h-7 w-full text-xs"
            disabled={busy}
          />
          <Button size="sm" disabled={busy || (!figure && !!why)} onClick={go}>
            {busy ? "Running…" : "Run sweep"}
          </Button>
          <Note className="mt-0">
            {msg ||
              (figure && figureRuns
                ? `${figureRuns.run.length} request${figureRuns.run.length > 1 ? "s" : ""} of the figure, on the server, which does nothing else meanwhile. They make one result set, shown as each finishes.`
                : "") ||
              why ||
              `${runs * seeds} run${runs * seeds > 1 ? "s" : ""}, ${fmtDuration(estimateSweepSeconds(plan))} on the server, which does nothing else meanwhile. The runs make one result set.`}
          </Note>
        </div>
        <Note className="mt-1">
          A 2D sweep also measures hardware counters, records where the misses come from and, when locate is among the
          operations, the cost of updates (slow for large n). A 3D sweep records the simulated misses and where they
          come from.
        </Note>
      </Step>
    </div>
  );
}
