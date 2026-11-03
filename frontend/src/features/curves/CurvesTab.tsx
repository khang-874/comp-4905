// Misses per operation as the tree grows. Runs sweeps on the backend and
// overlays saved result files, including ones produced on other machines.

import { useEffect, useMemo, useState } from "react";
import { useResults } from "@/state/results";
import { useStore } from "@/state/store";
import { MetricChart } from "./MetricChart";
import { CurveFilters } from "./CurveFilters";
import { allMetrics, facets, NOTHING_EXCLUDED, type Excluded } from "./metrics";
import { SweepForm } from "./SweepForm";

const DEFAULT_METRIC = "Simulated L1 misses / operation (machine model)";

// `active` is false while the tab is hidden. The charts cannot measure themselves then, so they are
// left out; the loaded results and chosen metrics are kept.
export function CurvesTab({ active }: { active: boolean }) {
  const machine = useStore((s) => s.machine)!;
  const sources = useResults((s) => s.sources);
  const load = useResults((s) => s.load);
  const add = useResults((s) => s.add);
  const toggle = useResults((s) => s.toggle);
  const setAll = useResults((s) => s.setAll);
  const [excluded, setExcluded] = useState<Excluded>(NOTHING_EXCLUDED);
  const [metric, setMetric] = useState(DEFAULT_METRIC);
  const metrics = useMemo(() => allMetrics(sources), [sources]);
  const values = useMemo(() => facets(sources), [sources]);

  useEffect(() => void load(), [load]);

  return (
    <div className="h-full overflow-y-auto">
      <SweepForm machine={machine} onResult={add} />
      <CurveFilters
        sources={sources}
        values={values}
        excluded={excluded}
        onExcluded={setExcluded}
        onToggleSource={toggle}
        onAllSources={setAll}
      />
      <div className="mt-2.5">
        {active && (
          <MetricChart sources={sources} excluded={excluded} metrics={metrics} metric={metric} onMetric={setMetric} />
        )}
      </div>
    </div>
  );
}
