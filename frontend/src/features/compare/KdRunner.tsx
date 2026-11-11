// Runs the kd-tree comparison on the server and adds each result to the page, one distribution and query mode at a
// time so the first bars appear early. Not pinned to a CPU, so noisier than `sqt_bench --mode kd`.

import { useState } from "react";
import { api, type ResultDoc } from "@/api/client";
import { Choice } from "@/components/Field";
import { Note } from "@/components/StatTable";
import { Button } from "@/components/ui/button";
import { fmtN } from "@/lib/format";
import { useStore } from "@/state/store";
import { kdKeyOfDoc } from "./kd";

const SIZES = [10000, 100000, 1000000];
const NONE: string[] = []; // a stable value for the store selector
const LEAVES = [10, 20, 40];
// Rough time of one distribution and query mode at each size, for the message while it runs.
const SECONDS: Record<number, number> = { 10000: 1, 100000: 6, 1000000: 35 };

export function KdRunner(props: { onResult(doc: ResultDoc): void; onRan(key: string | undefined): void }) {
  const dists = useStore((s) => s.machine?.distributions ?? NONE);
  const [n, setN] = useState(100000);
  const [dist, setDist] = useState("all");
  const [mode, setMode] = useState("both");
  const [leaf, setLeaf] = useState(20);
  const [seed, setSeed] = useState(1);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const go = async () => {
    const ds = dist === "all" ? dists : [dist];
    const ms = mode === "both" ? ["data", "uniform"] : [mode];
    const combos = ds.flatMap((d) => ms.map((m) => [d, m] as const));
    setBusy(true);
    let done = 0;
    try {
      for (const [d, m] of combos) {
        setMsg(
          `Running ${d}, queries ${m === "data" ? "at stored points" : "at random points"} (${done + 1} of ${combos.length})…`,
        );
        const doc = await api.kd({
          n,
          dists: [d],
          query_modes: [m],
          kd_leaf: leaf,
          seed,
          label: `kd ${m} seed ${seed} (run from the page)`,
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

  const total = (dist === "all" ? dists.length : 1) * (mode === "both" ? 2 : 1) * (SECONDS[n] ?? 6);
  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b pb-2 text-xs text-muted-foreground">
      <span className="font-semibold text-foreground">Run it</span>
      <span className="inline-flex items-center gap-1.5">
        points
        <Choice
          value={String(n)}
          onChange={(v) => setN(Number(v))}
          options={SIZES.map((x) => [String(x), fmtN(x)] as [string, string])}
          className="w-24"
        />
      </span>
      <span className="inline-flex items-center gap-1.5">
        distribution
        <Choice value={dist} onChange={setDist} options={["all", ...dists]} className="w-32" />
      </span>
      <span className="inline-flex items-center gap-1.5">
        queries
        <Choice
          value={mode}
          onChange={setMode}
          options={[
            ["both", "both"],
            ["data", "at stored points"],
            ["uniform", "at random points"],
          ]}
          className="w-40"
        />
      </span>
      <span className="inline-flex items-center gap-1.5">
        kd leaf size
        <Choice
          value={String(leaf)}
          onChange={(v) => setLeaf(Number(v))}
          options={LEAVES.map((x) => [String(x), String(x)] as [string, string])}
          className="w-20"
        />
      </span>
      <span className="inline-flex items-center gap-1.5">
        seed
        <Choice
          value={String(seed)}
          onChange={(v) => setSeed(Number(v))}
          options={[1, 2, 3, 4, 5].map((x) => [String(x), String(x)] as [string, string])}
          className="w-16"
        />
      </span>
      <Button size="sm" disabled={busy || !dists.length} onClick={go}>
        {busy ? "Running…" : "Run comparison"}
      </Button>
      <Note className="mt-0">{msg || `About ${total} s on the server, which does nothing else meanwhile.`}</Note>
    </div>
  );
}
