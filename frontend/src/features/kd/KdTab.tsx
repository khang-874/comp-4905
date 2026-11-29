// The skip quadtree against nanoflann's kd-tree. Separate from the Compare variants tab because it has its own data (the `kd`
// section of a result file, from `sqt_bench --mode kd` or the Run comparison button), its own choices and no use for
// that tab's filters.

import { useEffect } from "react";
import { KdPanel } from "@/features/compare/KdPanel";
import { useResults } from "@/state/results";

// `active` is false while the tab is hidden: the chart cannot measure itself then, so it is left out.
export function KdTab({ active }: { active: boolean }) {
  const sources = useResults((s) => s.sources);
  const load = useResults((s) => s.load);
  useEffect(() => void load(), [load]);
  return <div className="h-full overflow-y-auto">{active && <KdPanel sources={sources} />}</div>;
}
