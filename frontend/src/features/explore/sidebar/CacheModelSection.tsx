// Quadtree tab sidebar, section 3: the cache model (model, block size B, cache size M).

import { useState } from "react";
import { Choice, Field } from "@/components/Field";
import { Note, StatTable } from "@/components/StatTable";
import { bytes } from "@/lib/format";
import { useStore } from "@/state/store";
import { SectionTitle } from "./Sidebar";

const pow2 = (lo: number, hi: number) =>
  Array.from({ length: hi - lo + 1 }, (_, i): [string, string] => [String(2 ** (lo + i)), bytes(2 ** (lo + i))]);
const BLOCKS = pow2(4, 16);
const SIZES = pow2(8, 30);

export function CacheModelSection() {
  const m = useStore((s) => s.machine)!;
  const req = useStore((s) => s.simRequest);
  const setReq = useStore((s) => s.setSimRequest);
  const s = useStore((s) => s.sim);
  const t = useStore((s) => s.trace);
  // B and M are remembered while the machine model is selected.
  const [ideal, setIdeal] = useState({ B: 64, M: 32768 });
  const setIdealReq = (patch: Partial<typeof ideal>) => {
    const next = { ...ideal, ...patch };
    setIdeal(next);
    setReq({ model: "ideal", ...next });
  };
  const ops = Math.max(1, t?.ops.length ?? 0);
  return (
    <>
      <SectionTitle>3 · Cache model</SectionTitle>
      <Field label="Model">
        <Choice
          value={req.model}
          onChange={(model) => (model === "ideal" ? setIdealReq({}) : setReq({ model: "machine" }))}
          options={[
            ["machine", `this machine (${m.caches.map((c) => c.name).join(", ")})`],
            ["ideal", "ideal cache (B, M)"],
          ]}
        />
      </Field>
      {req.model === "ideal" && (
        <>
          <Field label="Block size B">
            <Choice value={String(ideal.B)} onChange={(B) => setIdealReq({ B: +B })} options={BLOCKS} />
          </Field>
          <Field label="Cache size M">
            <Choice value={String(ideal.M)} onChange={(M) => setIdealReq({ M: +M })} options={SIZES} />
          </Field>
        </>
      )}
      {s && t && (
        <>
          <StatTable
            rows={[
              ["Operations traced", t.ops.length.toLocaleString()],
              ["Accesses / operation", (s.accesses / ops).toFixed(1)],
              ...s.levels.map((l, i): [string, string] => [
                `${l.name} misses / operation`,
                (s.misses[i] / ops).toFixed(2),
              ]),
            ]}
          />
          <Note>Cache starts empty, so early operations miss more. The Compare variants tab discards a warm-up.</Note>
        </>
      )}
    </>
  );
}
