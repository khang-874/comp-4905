// Everything measured, on one page: run a sweep or load saved result files, choose which sets and settings to show,
// then read the misses against n (the curves) and, below, the same data at one size (variants side by side, where
// the misses are, updates, the kd-tree). One set of choices drives both, so there is no second place to pick data.

import { useEffect, useMemo, useState } from "react";
import { CompareSection } from "@/features/compare/CompareSection";
import { CurveFilters } from "@/features/curves/CurveFilters";
import { MetricChart } from "@/features/curves/MetricChart";
import { allMetrics, facets, filterSources, NOTHING_EXCLUDED, type Excluded } from "@/features/curves/metrics";
import { SweepForm } from "@/features/curves/SweepForm";
import { useResults } from "@/state/results";
import { useStore } from "@/state/store";

const DEFAULT_METRIC = "Simulated L1 misses / operation (machine model)";

// `active` is false while the tab is hidden. The charts cannot measure themselves then, so they are left out; the
// loaded results and chosen metrics are kept.
export function ResultsTab({ active }: { active: boolean }) {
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
  const visible = useMemo(() => filterSources(sources, excluded), [sources, excluded]);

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
      <CompareSection sources={visible} all={sources} metric={metric} active={active} />
    </div>
  );
}
