// The three choices the one-size views share: how many points, which distribution, which node placement. They offer
// what the page's filters leave.

import { useMemo, useState } from "react";
import { Choice } from "@/components/Field";
import type { Source } from "@/features/curves/metrics";
import { fmtN } from "@/lib/format";
import { choices } from "./compare";

const pick = <T,>(wanted: T | undefined, options: T[], fallback: T | undefined): T | undefined =>
  wanted !== undefined && options.includes(wanted) ? wanted : fallback;

export function useOneSize(sources: Source[]) {
  const options = useMemo(() => choices(sources), [sources]);
  const [want, setWant] = useState<{ n?: number; dist?: string; alloc?: string }>({});
  const n = pick(want.n, options.ns, options.ns[options.ns.length - 1]);
  const dist = pick(want.dist, options.dists, options.dists[0]);
  const alloc = pick(want.alloc, options.allocs, options.allocs.includes("arena") ? "arena" : options.allocs[0]);
  const where = useMemo(
    () => (n !== undefined && dist !== undefined && alloc !== undefined ? { n, dist, alloc } : undefined),
    [n, dist, alloc],
  );
  const bar = (
    <>
      <span className="inline-flex items-center gap-1.5">
        points
        <Choice
          value={String(n ?? "")}
          onChange={(v) => setWant((w) => ({ ...w, n: Number(v) }))}
          options={options.ns.map((x) => [String(x), fmtN(x)] as [string, string])}
          className="w-24"
        />
      </span>
      <span className="inline-flex items-center gap-1.5">
        distribution
        <Choice
          value={dist ?? ""}
          onChange={(v) => setWant((w) => ({ ...w, dist: v }))}
          options={options.dists}
          className="w-32"
        />
      </span>
      <span className="inline-flex items-center gap-1.5">
        node placement
        <Choice
          value={alloc ?? ""}
          onChange={(v) => setWant((w) => ({ ...w, alloc: v }))}
          options={options.allocs}
          className="w-28"
        />
      </span>
    </>
  );
  // for a caller that sets the size (a paper figure); the choices still fall back to what the data offers
  const select = (w: { n?: number; dist?: string; alloc?: string }) => setWant((x) => ({ ...x, ...w }));
  return { where, bar, select };
}
