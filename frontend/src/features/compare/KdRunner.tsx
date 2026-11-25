// Runs the kd-tree comparison on the server for every combination of the chosen settings and adds the results to the
// page, one run at a time so the first bars appear early. One press makes one result set. Not pinned to a CPU, so
// noisier than `sqt_bench --mode kd`.

import { useState } from "react";
import { api, type ResultDoc } from "@/api/client";
import { AddSize, Chips, Row } from "@/components/Chips";
import { Note } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { fmtN } from "@/lib/format";
import { useStore } from "@/state/store";
import { kdKeyOfDoc } from "./kd";

const NONE: string[] = []; // a stable value for the store selector
const byNumber = (a: string, b: string) => Number(a) - Number(b);
const MODES = ["data", "uniform"];
const modeText = (m: string) => (m === "data" ? "at stored points" : "at random points");
// Rough seconds of one distribution and query mode at each size, for the message while it runs.
const SECONDS: Record<number, number> = { 10000: 1, 100000: 6, 1000000: 50 };
const seconds = (n: number) => SECONDS[n] ?? (n <= 10000 ? 1 : n <= 100000 ? 6 : 50 * (n / 1000000));
// Measured on the PC at 2,000,000 points: 104 s on uniform points, 655 s on clustered ones (PCL's large boxes). Other
// skewed sets were not timed at that size; they are taken to be as slow.
const SKEWED = ["clustered", "ring", "zipf"];

export function KdRunner(props: { onResult(doc: ResultDoc): void; onRan(key: string | undefined): void }) {
  const allDists = useStore((s) => s.machine?.distributions ?? NONE);
  const [sizeOptions, setSizeOptions] = useState(["10000", "100000", "1000000"]);
  const [sizes, setSizes] = useState(["100000"]);
  const [dists, setDists] = useState<string[]>(["uniform"]);
  const [modes, setModes] = useState(MODES);
  const [leafOptions, setLeafOptions] = useState(["10", "20", "40"]);
  const [leaves, setLeaves] = useState(["20"]);
  const [seedChoice, setSeeds] = useState(["1"]);
  const [pcl, setPcl] = useState(["PCL octree"]); // pressed = PCL's octree runs beside the two trees
  const [depthOptions, setDepthOptions] = useState(["0", "8", "10", "12"]);
  const [depths, setDepths] = useState(["0"]); // PCL octree depth, 0 = automatic (about the kd leaf size per voxel)
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  // The distributions arrive with the machine description; until the first is chosen, nothing is.
  const chosenDists = dists.filter((d) => allDists.includes(d));
  const combos = sizes.flatMap((n) =>
    chosenDists.flatMap((d) =>
      modes.flatMap((m) =>
        seedChoice.flatMap((seed) =>
          leaves.flatMap((leaf) =>
            (pcl.length ? depths : ["0"]).map((depth) => ({
              n: Number(n),
              d,
              m,
              seed: Number(seed),
              leaf: Number(leaf),
              depth: Number(depth),
            })),
          ),
        ),
      ),
    ),
  );
  const total = combos.reduce((t, c) => t + seconds(c.n) * (pcl.length && SKEWED.includes(c.d) && c.n >= 1000000 ? 6 : 1), 0);

  const go = async () => {
    setBusy(true);
    const label = `kd run ${new Date().toTimeString().slice(0, 8)} (from the page)`; // one set per press
    let done = 0;
    try {
      for (const c of combos) {
        setMsg(
          `Running ${fmtN(c.n)} points, ${c.d}, queries ${modeText(c.m)}, leaf ${c.leaf}${pcl.length ? `, PCL depth ${c.depth || "auto"}` : ""}, seed ${c.seed} (${done + 1} of ${combos.length})…`,
        );
        const doc = await api.kd({
          n: c.n,
          dists: [c.d],
          query_modes: [c.m],
          kd_leaf: c.leaf,
          pcl: pcl.length > 0,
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

  return (
    <div className="mb-2 border-b pb-2 text-xs">
      <div className="flex flex-wrap gap-x-6">
        <Row label="Point counts">
          <div className="flex flex-wrap items-center gap-1">
            <Chips names={sizeOptions} value={sizes} onChange={setSizes} text={(n) => fmtN(Number(n))} />
            <AddSize onAdd={addTo(setSizeOptions, setSizes)} />
          </div>
        </Row>
        <Row label="Distributions">
          <Chips names={allDists} value={dists} onChange={setDists} />
        </Row>
        <Row label="Queries">
          <Chips names={MODES} value={modes} onChange={setModes} text={modeText} />
        </Row>
        <Row label="kd leaf size">
          <div className="flex flex-wrap items-center gap-1">
            <Chips names={leafOptions} value={leaves} onChange={setLeaves} />
            <AddSize onAdd={addTo(setLeafOptions, setLeaves)} what="a leaf size" example="e.g. 30" />
          </div>
        </Row>
        <Row label="PCL octree">
          <Chips names={["PCL octree"]} value={pcl} onChange={setPcl} text={() => "run it too"} />
        </Row>
        {pcl.length > 0 && (
          <Row label="PCL depth">
            <div className="flex flex-wrap items-center gap-1">
              <Chips names={depthOptions} value={depths} onChange={setDepths} text={(d) => (d === "0" ? "auto" : d)} />
              <AddSize onAdd={addTo(setDepthOptions, setDepths)} what="a depth" example="1 to 16 (deeper ones need GBs)" />
            </div>
          </Row>
        )}
        <Row label="Seeds">
          <Chips names={["1", "2", "3", "4", "5"]} value={seedChoice} onChange={setSeeds} />
        </Row>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
        <Button size="sm" disabled={busy || !combos.length} onClick={go}>
          {busy ? "Running…" : "Run comparison"}
        </Button>
        <Note className="mt-0">
          {msg ||
            (combos.length
              ? `${combos.length} run${combos.length > 1 ? "s" : ""}, about ${Math.round(total)} s on the server, which does nothing else meanwhile. The runs make one result set.`
              : "Choose at least one of each.")}
        </Note>
      </div>
    </div>
  );
}
