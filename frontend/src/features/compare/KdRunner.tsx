// Runs the kd-tree comparison on the server for every combination of the chosen settings and adds the results to the
// page, one run at a time so the first bars appear early. Three steps: the data, the trees, the run. One press makes one
// result set. Not pinned to a CPU, so noisier than `sqt_bench --mode kd`.

import { useEffect, useState, type ReactNode } from "react";
import { api, type DatasetInfo, type ResultDoc } from "@/api/client";
import { AddSize, Chips, Row } from "@/components/Chips";
import { Choice } from "@/components/Field";
import { Note } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fmtN } from "@/lib/format";
import { useStore } from "@/state/store";
import { kdKeyOfDoc } from "./kd";
import { KdDataStep } from "./KdDataStep";
import { clampSizes, defaultRunName, estimateSeconds, planRuns } from "./kdPlan";
import { offered, PAPER_KD_QUICK } from "./paperPresets";

const NONE: string[] = []; // a stable value for the store selector
const byNumber = (a: string, b: string) => Number(a) - Number(b);
const MODES = ["data", "uniform"];
const modeText = (m: string) => (m === "data" ? "at stored points" : "at random points");

function Step(props: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="grid grid-cols-[20px_1fr] gap-x-2">
      <span className="mt-0.5 flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground">
        {props.n}
      </span>
      <div>
        <h3 className="text-xs font-bold">{props.title}</h3>
        <div className="mt-0.5">{props.children}</div>
      </div>
    </section>
  );
}

export function KdRunner(props: { onResult(doc: ResultDoc): void; onRan(key: string | undefined): void }) {
  const allDists = useStore((s) => s.machine?.distributions ?? NONE);
  const [source, setSource] = useState<"generated" | "dataset">("generated");
  const [datasets, setDatasets] = useState<DatasetInfo[]>([]);
  const [datasetName, setDatasetName] = useState<string>();
  const [sizeOptions, setSizeOptions] = useState(["10000", "100000", "1000000"]);
  const [sizes, setSizes] = useState(["100000"]);
  const [dists, setDists] = useState<string[]>(["uniform"]);
  const [dimChoice, setDimChoice] = useState<"2" | "3">("2"); // generated points only; a data set is as its file says
  const [modes, setModes] = useState(MODES);
  const [leafOptions, setLeafOptions] = useState(["10", "20", "40"]);
  const [leaves, setLeaves] = useState(["20"]);
  const [seedChoice, setSeeds] = useState(["1"]);
  const [pcl, setPcl] = useState(["PCL octree"]); // pressed = PCL's octree runs beside the two trees
  const [depthOptions, setDepthOptions] = useState(["0", "8", "10", "12"]);
  const [depths, setDepths] = useState(["0"]); // PCL octree depth, 0 = automatic (about the kd leaf size per voxel)
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const refresh = () =>
    api
      .datasets()
      .then((list) => {
        setDatasets(list);
        setDatasetName((cur) => (cur && list.some((d) => d.name === cur) ? cur : list[0]?.name));
      })
      .catch(() => undefined); // an old server without the endpoint: only generated points are offered
  useEffect(() => void refresh(), []);

  const dataset = datasets.find((d) => d.name === datasetName);
  // The distributions arrive with the machine description; until the first is chosen, nothing is.
  const chosenDists = dists.filter((d) => allDists.includes(d));
  const usePcl = pcl.length > 0;
  const combos = planRuns({
    source,
    sizes: sizes.map(Number),
    dists: chosenDists,
    dim: dimChoice === "3" ? 3 : 2,
    dataset: dataset && { name: dataset.name, max_n: dataset.max_n, dim: dataset.dim },
    modes,
    seeds: seedChoice.map(Number),
    leaves: leaves.map(Number),
    pcl: usePcl,
    depths: depths.map(Number),
  });
  const dropped = source === "dataset" && dataset ? clampSizes(sizes.map(Number), dataset.max_n).dropped : [];
  const total = estimateSeconds(combos, usePcl);

  const switchSource = (s: "generated" | "dataset") => {
    setSource(s);
    // A data set's points are the queries' natural place, and its extent is often far from the whole space.
    setModes(s === "dataset" ? ["data"] : MODES);
  };

  // Set the steps to the report's kd comparison (paperPresets.ts). It does not run it: the reader presses Run comparison.
  const choosePaper = () => {
    const p = PAPER_KD_QUICK;
    const ids = (xs: number[]) => xs.map(String);
    switchSource("generated");
    setSizeOptions((o) => [...new Set([...o, ...ids(p.sizes)])].sort(byNumber));
    setSizes(ids(p.sizes));
    setDists(offered(p.dists, allDists));
    setDimChoice(p.dim === 3 ? "3" : "2");
    setModes(p.modes);
    setSeeds(ids(p.seeds));
    setLeafOptions((o) => [...new Set([...o, ...ids(p.leaves)])].sort(byNumber));
    setLeaves(ids(p.leaves));
    setPcl(p.pcl ? ["PCL octree"] : []);
  };

  const go = async () => {
    setBusy(true);
    const label = name.trim() || defaultRunName(new Date()); // one set per press
    let done = 0;
    try {
      for (const c of combos) {
        setMsg(
          `Running ${fmtN(c.n)} points, ${c.dataset ?? c.dist}${c.dim === 3 && !c.dataset ? " 3D" : ""}, queries ${modeText(c.mode)}, leaf ${c.leaf}${usePcl ? `, PCL depth ${c.depth || "auto"}` : ""}, seed ${c.seed} (${done + 1} of ${combos.length})…`,
        );
        const doc = await api.kd({
          n: c.n,
          ...(c.dataset ? { dataset: c.dataset } : { dists: [c.dist] }),
          dim: c.dim,
          query_modes: [c.mode],
          kd_leaf: c.leaf,
          pcl: usePcl,
          pcl_depth: c.depth,
          seed: c.seed,
          label: `${label} seed ${c.seed}`,
        });
        props.onResult(doc);
        props.onRan(kdKeyOfDoc(doc));
        done++;
      }
      setMsg("");
    } catch (e) {
      setMsg(
        (e instanceof Error ? e.message : String(e)) +
          (done ? ` ${done} of ${combos.length} finished and are shown.` : ""),
      );
    } finally {
      setBusy(false);
    }
  };

  const addTo =
    (set: (f: (o: string[]) => string[]) => void, pick: (f: (c: string[]) => string[]) => void) => (n: number) => {
      const id = String(n);
      set((o) => (o.includes(id) ? o : [...o, id].sort(byNumber)));
      pick((c) => (c.includes(id) ? c : [...c, id].sort(byNumber)));
    };

  const why = !combos.length
    ? source === "dataset" && !dataset
      ? "Choose or upload a data set."
      : dropped.length && dataset
        ? `This data set allows at most ${fmtN(dataset.max_n)} points per run. Pick a smaller point count.`
        : "Choose at least one of each."
    : "";

  return (
    <div className="mb-2 flex flex-col gap-2.5 border-b pb-2.5 text-xs">
      <Step n={1} title="Data">
        <KdDataStep
          source={source}
          onSource={switchSource}
          datasets={datasets}
          dataset={datasetName}
          onDataset={setDatasetName}
          onUploaded={(d) => {
            setDatasets((list) => [d, ...list.filter((x) => x.name !== d.name)]);
            setDatasetName(d.name);
          }}
          disabled={busy}
        />
        <div className="mt-1 flex flex-wrap gap-x-6">
          <Row label="Point counts">
            <div className="flex flex-wrap items-center gap-1">
              <Chips names={sizeOptions} value={sizes} onChange={setSizes} text={(n) => fmtN(Number(n))} />
              <AddSize onAdd={addTo(setSizeOptions, setSizes)} />
            </div>
          </Row>
          {source === "generated" && (
            <Row label="Dimension">
              <Choice
                value={dimChoice}
                onChange={(v) => setDimChoice(v === "3" ? "3" : "2")}
                options={[
                  ["2", "2D (PCL gets z = 0)"],
                  ["3", "3D"],
                ]}
                className="w-40"
              />
            </Row>
          )}
          {source === "generated" && (
            <Row label="Distributions">
              <Chips names={allDists} value={dists} onChange={setDists} />
            </Row>
          )}
          <Row label="Queries">
            <Chips names={MODES} value={modes} onChange={setModes} text={modeText} />
          </Row>
          <Row label="Seeds">
            <Chips names={["1", "2", "3", "4", "5"]} value={seedChoice} onChange={setSeeds} />
          </Row>
        </div>
      </Step>
      <Step n={2} title="Trees">
        <div className="flex flex-wrap gap-x-6">
          <Row label="kd leaf size">
            <div className="flex flex-wrap items-center gap-1">
              <Chips names={leafOptions} value={leaves} onChange={setLeaves} />
              <AddSize onAdd={addTo(setLeafOptions, setLeaves)} what="a leaf size" example="e.g. 30" />
            </div>
          </Row>
          <Row label="PCL octree">
            <Chips names={["PCL octree"]} value={pcl} onChange={setPcl} text={() => "run it too"} />
          </Row>
          {usePcl && (
            <Row label="PCL depth">
              <div className="flex flex-wrap items-center gap-1">
                <Chips
                  names={depthOptions}
                  value={depths}
                  onChange={setDepths}
                  text={(d) => (d === "0" ? "auto" : d)}
                />
                <AddSize
                  onAdd={addTo(setDepthOptions, setDepths)}
                  what="a depth"
                  example="1 to 16 (deeper ones need GBs)"
                />
              </div>
            </Row>
          )}
        </div>
      </Step>
      <Step n={3} title="Run">
        <div className="flex flex-wrap items-center gap-2.5">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={defaultRunName(new Date())}
            aria-label="Name of the run"
            className="h-7 w-48 text-xs"
            disabled={busy}
          />
          <Button size="sm" disabled={busy || !combos.length} onClick={go}>
            {busy ? "Running…" : "Run comparison"}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={choosePaper}>
            Paper settings (quick)
          </Button>
          <Note className="mt-0">
            {msg ||
              why ||
              `${combos.length} run${combos.length > 1 ? "s" : ""}, about ${Math.round(total)} s on the server, which does nothing else meanwhile. The runs make one result set${dropped.length ? `; ${dropped.map(fmtN).join(", ")} points are left out (more than the data set allows)` : ""}.`}
          </Note>
        </div>
      </Step>
    </div>
  );
}
